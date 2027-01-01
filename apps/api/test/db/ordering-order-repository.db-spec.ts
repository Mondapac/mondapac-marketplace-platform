import { PLATFORM_DISCOUNT_TAX } from '../../src/modules/ordering/domain/discounts';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import { testReference } from '../support/ordering-fakes';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaMoneyCheckReader } from '../../src/modules/ordering/infrastructure/prisma-money-check.reader';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { markDelivered, markShipped } from '../../src/modules/ordering/domain/order';
import type {
  FreeDeliveryReason,
  OrderState,
  SellerOrder,
} from '../../src/modules/ordering/domain/order';
import { FREE_DELIVERY_REASONS } from '../../src/modules/promotions/domain/calculation/types';
import type {
  OrderFilter,
  SellerOrderFilter,
  SellerOrderSort,
} from '../../src/modules/ordering/application/ports/order.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { orderingOrdersOwnerTestDatabaseUrl, orderingOrdersTestDatabaseUrl } from './test-database';

// The order store on PostgreSQL (ordering.orders, seller_orders, order_lines), as the application
// role, for both Market fixtures: round trip with the seller split, the optimistic version, the
// keyset page, the Market guard, and the CHECKs and unique indexes the application would never
// violate but the database must still refuse.

const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const UNIQUE = '23505';
const CHECK = '23514';

describe.each(TEST_MARKETS)('order repository in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  let db: Persistence;
  let repository: PrismaOrderRepository;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: orderingOrdersTestDatabaseUrl() });
    repository = new PrismaOrderRepository(db.service);
    sql = new Client({ connectionString: orderingOrdersTestDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: orderingOrdersOwnerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  const filterOf = (over: Partial<OrderFilter> = {}): OrderFilter => ({
    status: null,
    reference: null,
    paymentState: null,
    sellerId: null,
    fulfilment: null,
    from: null,
    to: null,
    parties: null,
    ...over,
  });

  const newOrder = (accountId = ids.next<'Account'>(), at = T0): OrderState => {
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    return {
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
      paymentExpiresAt: at.add({ minutes: 30 }),
      createdAt: at,
      confirmedAt: null,
      cancelledAt: null,
      version: 1,
      taxStrategyId: ids.next<'TaxStrategy'>(),
      platformRegistered: null,
      platformRegistrationPeriodId: null,
      shipToSealed: `v1.ship-to-of-${orderId}`,
      sellerOrders: [
        {
          id: sellerOrderId,
          sellerId: ids.next<'Seller'>(),
          position: 1,
          subtotal: 2500n,
          shipping: 0n,
          discount: 0n,
          shippingDiscount: 0n,
          freeDeliveryReason: null,
          shippingTaxRateBps: null,
          shippingTax: null,
          shippingTaxInclusive: null,
          sellerRegistered: null,
          registrationPeriodId: null,
          total: 2500n,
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
          deliveryQuote: null,
        },
      ],
      lines: [
        {
          id: ids.next<'OrderLine'>(),
          sellerOrderId,
          offerId: ids.next<'Offer'>(),
          variantId: ids.next<'Variant'>(),
          quantity: 2,
          unitPrice: money(1250n, currency),
          lineAmount: 2500n,
          discountAmount: 0n,
          discountSellerShare: 0n,
          discountPlatformShare: 0n,
          taxInclusive: true,
          reservationLineId: ids.next<'ReservationLine'>(),
          commissionRateBps: 1500,
          commissionRateReason: 'standard',
          exclusiveSeller: false,
          taxRateBps: 1000,
          taxAmount: 227n,
          taxCategoryCode: 'taxable',
        },
      ],
    };
  };

  it('round-trips an order with its seller orders and lines', async () => {
    const order = newOrder();
    await value(market, () => repository.insert(market, order));

    const read = await value(market, () => repository.findById(market, order.id));
    const own = await value(market, () => repository.findOwn(market, order.id, order.accountId));
    const foreign = await value(market, () =>
      repository.findOwn(market, order.id, ids.next<'Account'>()),
    );

    expect(read).toEqual(order);
    expect(own).toEqual(order);
    expect(foreign).toBeNull();
  });

  describe('an order paid partly with store credit (marketing 3.1b)', () => {
    /** Checkout writes no credit yet: the owner role sets it on an order the card holds. */
    const authorised = async (credit: bigint) => {
      const order = newOrder();
      await value(market, () => repository.insert(market, order));
      await owner.query('UPDATE ordering.orders SET credit_amount = $2 WHERE id = $1', [
        order.id,
        credit,
      ]);
      await value(market, () =>
        repository.save(market, {
          ...order,
          paymentState: 'authorised',
          stripePaymentIntentId: `pi_${order.id.replaceAll('-', '')}`,
        }),
      );
      return order;
    };
    const due = async (at: Temporal.Instant, target = market) =>
      value(target, () => repository.findPaymentsToFinish(target, at, 50));
    const now = T0.add({ minutes: 10 });

    it('reads the credit, and queues the order for the worker until it is settled', async () => {
      const order = await authorised(1000n);
      const mine = async (at: Temporal.Instant, target = market) =>
        (await due(at, target)).filter((row) => row.orderId === order.id);
      const found = await value(market, () => repository.findById(market, order.id));
      expect(found?.credit).toBe(1000n);
      expect(await mine(now)).toEqual([]);

      await value(market, () => repository.schedulePaymentFinish(market, order.id, now));
      expect(await mine(now.subtract({ seconds: 1 }))).toEqual([]);
      expect(await mine(now, other)).toEqual([]);
      const waiting = { orderId: order.id, attempts: 0 };
      expect(await mine(now)).toEqual([waiting]);

      // One of two runs at once gets it, and the version of the order stays.
      const next = now.add({ minutes: 5 });
      const claim = () =>
        value(market, () => repository.claimPaymentFinish(market, waiting, next, 'authorised'));
      expect((await Promise.all([claim(), claim()])).sort()).toEqual([false, true]);
      expect(await mine(now)).toEqual([]);
      expect(await mine(next)).toEqual([{ orderId: order.id, attempts: 1 }]);
      const after = await value(market, () => repository.findById(market, order.id));
      expect(after?.version).toBe(found!.version);

      await value(market, () =>
        repository.save(market, {
          ...after!,
          status: 'cancelled',
          cancelReason: 'payment-failed',
          paymentState: 'voided',
          cancelledAt: now,
        }),
      );
      expect(await mine(next)).toEqual([]);
      expect(
        await value(market, () =>
          repository.claimPaymentFinish(
            market,
            { orderId: order.id, attempts: 1 },
            next,
            'authorised',
          ),
        ),
      ).toBe(false);
    });

    it('queues an order without credit too, and starts its tries again', async () => {
      const order = await authorised(0n);
      await value(market, () => repository.schedulePaymentFinish(market, order.id, now));
      const waiting = { orderId: order.id, attempts: 0 };
      expect(await due(now)).toContainEqual(waiting);
      await value(market, () => repository.claimPaymentFinish(market, waiting, now, 'authorised'));
      expect(await due(now)).toContainEqual({ ...waiting, attempts: 1 });
      await value(market, () => repository.schedulePaymentFinish(market, order.id, now));
      expect(await due(now)).toContainEqual(waiting);
      // Tries without a time to look at it make no sense.
      await expect(
        sql.query(
          'UPDATE ordering.orders SET credit_finish_at = NULL, credit_finish_attempts = 1 WHERE id = $1',
          [order.id],
        ),
      ).rejects.toMatchObject({ code: CHECK });
    });

    it('queues an order an earlier version stored, and leaves the queue when it is settled', async () => {
      const order = await authorised(0n);
      const timeOf = async () => {
        const { rows } = await owner.query<{ at: Date | null }>(
          'SELECT credit_finish_at AS at FROM ordering.orders WHERE id = $1',
          [order.id],
        );
        return rows[0]!.at;
      };
      const queue = (before: Temporal.Instant) =>
        value(market, () => repository.queueForgottenPayments(market, before, now));
      await queue(order.createdAt);
      expect(await timeOf()).toBeNull();
      await queue(order.createdAt.add({ minutes: 1 }));
      expect((await timeOf())?.getTime()).toBe(now.epochMilliseconds);
      const stored = (await value(market, () => repository.findById(market, order.id)))!;
      await value(market, () =>
        repository.save(market, {
          ...stored,
          status: 'cancelled',
          cancelReason: 'payment-failed',
          paymentState: 'voided',
          cancelledAt: now,
        }),
      );
      expect(await timeOf()).toBeNull();
    });

    it('hands out the orders of which no payment event came, apart from the held ones', async () => {
      const order = newOrder();
      await value(market, () => repository.insert(market, order));
      await value(market, () => repository.schedulePaymentFinish(market, order.id, now));
      const mine = async (at = now, target = market) =>
        (await value(target, () => repository.findPaymentsToConfirm(target, at, 50))).filter(
          (row) => row.orderId === order.id,
        );
      // No PaymentIntent: there is nothing to ask Stripe about.
      expect(await mine()).toEqual([]);
      const paymentIntentId = `pi_${order.id.replaceAll('-', '')}`;
      await value(market, () =>
        repository.save(market, { ...order, stripePaymentIntentId: paymentIntentId }),
      );
      const waiting = { orderId: order.id, attempts: 0 };
      expect(await mine()).toEqual([{ ...waiting, paymentIntentId }]);
      expect(await mine(now.subtract({ seconds: 1 }))).toEqual([]);
      expect(await mine(now, other)).toEqual([]);
      expect((await due(now)).map((row) => row.orderId)).not.toContain(order.id);
      const claim = (state: 'none' | 'authorised') =>
        value(market, () =>
          repository.claimPaymentFinish(market, waiting, now.add({ minutes: 5 }), state),
        );
      expect(await claim('authorised')).toBe(false);
      expect((await Promise.all([claim('none'), claim('none')])).sort()).toEqual([false, true]);
      expect(await mine()).toEqual([]);
    });
  });

  it('keeps the frozen shipping tax with its rate and price basis', async () => {
    const base = newOrder();
    const order = {
      ...base,
      sellerOrders: base.sellerOrders.map((seller) => ({
        ...seller,
        shippingTaxRateBps: 1000,
        shippingTax: 45n,
        shippingTaxInclusive: true,
      })),
    };
    await value(market, () => repository.insert(market, order));

    // A tax-exclusive order is charged on top: its seller total may exceed subtotal plus shipping.
    const exclusive = newOrder();
    const topped = {
      ...exclusive,
      total: money(2500n + 500n + 250n + 50n, currency),
      sellerOrders: exclusive.sellerOrders.map((seller) => ({
        ...seller,
        shipping: 500n,
        discount: 0n,
        shippingDiscount: 0n,
        freeDeliveryReason: null,
        shippingTaxRateBps: 1000,
        shippingTax: 50n,
        shippingTaxInclusive: false,
        total: 2500n + 500n + 250n + 50n,
      })),
    };
    await value(market, () => repository.insert(market, topped));
    expect(await value(market, () => repository.findById(market, topped.id))).toEqual(topped);

    expect(await value(market, () => repository.findById(market, order.id))).toEqual(order);
    // The three columns go together and stay in range, even for the table owner; the application
    // role cannot change them at all.
    const attempt = (set: string) =>
      owner
        .query(`UPDATE ordering.seller_orders SET ${set} WHERE id = '${order.sellerOrders[0]!.id}'`)
        .then(
          () => 'allowed',
          (error: { code?: string }) => error.code,
        );
    expect(await attempt('shipping_tax_inclusive = NULL')).toBe(CHECK);
    expect(await attempt('shipping_tax_rate_bps = 5001')).toBe(CHECK);
    expect(await attempt('shipping_tax_amount = -1')).toBe(CHECK);
    await expect(
      sql.query(`UPDATE ordering.seller_orders SET shipping_tax_amount = 0 WHERE id = $1`, [
        order.sellerOrders[0]!.id,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it("keeps the seller's frozen registration: yes, no or unknown, and never changes it", async () => {
    const place = async (sellerRegistered: boolean | null) => {
      const base = newOrder();
      const order = {
        ...base,
        sellerOrders: base.sellerOrders.map((seller) => ({
          ...seller,
          sellerRegistered,
          registrationPeriodId:
            sellerRegistered === null ? null : ids.next<'TaxRegistrationPeriod'>(),
        })),
      };
      await value(market, () => repository.insert(market, order));
      expect(await value(market, () => repository.findById(market, order.id))).toEqual(order);
      return order;
    };
    await place(true);
    await place(null);
    const order = await place(false);
    const sellerOrderId = order.sellerOrders[0]!.id;
    // Both or neither, even for the table owner; the application role cannot change either.
    for (const column of ['seller_registered', 'registration_period_id']) {
      await expect(
        owner.query(`UPDATE ordering.seller_orders SET ${column} = NULL WHERE id = $1`, [
          sellerOrderId,
        ]),
      ).rejects.toMatchObject({
        code: CHECK,
        constraint: 'seller_orders_registration_check',
      });
      await expect(
        sql.query(`UPDATE ordering.seller_orders SET ${column} = NULL WHERE id = $1`, [
          sellerOrderId,
        ]),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  describe('the charged delivery quote', () => {
    const withQuote = (base: OrderState): OrderState => ({
      ...base,
      total: money(2500n + 1150n, currency),
      sellerOrders: base.sellerOrders.map((seller) => ({
        ...seller,
        shipping: 1150n,
        discount: 0n,
        shippingDiscount: 0n,
        freeDeliveryReason: null,
        shippingTaxRateBps: 1000,
        shippingTax: 105n,
        shippingTaxInclusive: true,
        total: 2500n + 1150n,
        deliveryQuote: {
          quoteId: ids.next<'DeliveryQuote'>(),
          fleet: 'uber_direct',
          quoteAmount: 1000n,
          marginAmount: 150n,
          parcel: {
            weightGrams: 7400,
            heaviestItemGrams: 2500,
            volumeLitres: 24,
            temperature: 'frozen',
            classes: ['aerosol', 'hazardous-materials'],
            itemCount: 3,
            declaredValueMinor: 2099,
          },
          quotedAt: T0,
          expiresAt: T0.add({ minutes: 10 }),
        },
      })),
    });

    it('round-trips the fleet, the fleet price, the margin and the expiry of a seller order', async () => {
      const order = withQuote(newOrder());
      await value(market, () => repository.insert(market, order));
      const read = await value(market, () => repository.findById(market, order.id));
      expect(read).toEqual(order);
      expect(read?.sellerOrders[0]?.deliveryQuote).toMatchObject({
        fleet: 'uber_direct',
        quoteAmount: 1000n,
        marginAmount: 150n,
      });
    });

    it('holds a pickup and an older order without a quote', async () => {
      const order = newOrder();
      await value(market, () => repository.insert(market, order));
      const read = await value(market, () => repository.findById(market, order.id));
      expect(read?.sellerOrders[0]?.deliveryQuote).toBeNull();
    });

    it('refuses a quote that is not all there, a fleet that is not one, or a price that does not add up', async () => {
      const order = withQuote(newOrder());
      await value(market, () => repository.insert(market, order));
      const id = order.sellerOrders[0]!.id;
      const attempt = (set: string) =>
        owner.query(`UPDATE ordering.seller_orders SET ${set} WHERE id = '${id}'`).then(
          () => 'allowed',
          (error: { code?: string }) => error.code,
        );
      expect(await attempt('delivery_quote_fleet = NULL')).toBe(CHECK);
      expect(await attempt("delivery_quote_fleet = 'other-courier'")).toBe(CHECK);
      expect(await attempt('delivery_margin_amount = 151')).toBe(CHECK);
      expect(await attempt("delivery_parcel = '[]'::jsonb")).toBe(CHECK);
      expect(await attempt('delivery_quote_amount = -1, delivery_margin_amount = 1151')).toBe(
        CHECK,
      );
      // The application role cannot change a charged quote at all.
      await expect(
        sql.query(`UPDATE ordering.seller_orders SET delivery_margin_amount = 0 WHERE id = $1`, [
          id,
        ]),
      ).rejects.toMatchObject({ code: '42501' });
    });
  });

  it('saves under the version and refuses a stale write', async () => {
    const order = newOrder();
    await value(market, () => repository.insert(market, order));
    const paid = {
      ...order,
      status: 'confirmed' as const,
      paymentState: 'captured' as const,
      stripePaymentIntentId: `pi_test_${order.id}`,
      confirmedAt: T0.add({ minutes: 5 }),
    };

    expect(await value(market, () => repository.save(market, paid))).toBe('saved');
    expect(await value(market, () => repository.save(market, paid))).toBe('stale');
    const read = await value(market, () => repository.findById(market, order.id));
    expect(read).toMatchObject({ status: 'confirmed', paymentState: 'captured', version: 2 });
  });

  it('lists newest first with a keyset cursor, by account and by status', async () => {
    const account = ids.next<'Account'>();
    const rows = [0, 1, 2].map((n) => newOrder(account, T0.add({ minutes: 60 + n })));
    for (const row of rows) await value(market, () => repository.insert(market, row));

    const first = await value(market, () =>
      repository.listOwn(market, account, { limit: 2, after: null }),
    );
    const second = await value(market, () =>
      repository.listOwn(market, account, {
        limit: 2,
        after: { createdAt: first[1]!.createdAt, id: first[1]!.id },
      }),
    );
    const pending = await value(market, () => repository.findPending(market, account));
    const confirmed = await value(market, () =>
      repository.listAll(market, filterOf({ status: 'confirmed' }), { limit: 100, after: null }),
    );

    expect(first.map((o) => o.id)).toEqual([rows[2]!.id, rows[1]!.id]);
    expect(second.map((o) => o.id)).toEqual([rows[0]!.id]);
    expect(pending).toHaveLength(3);
    expect(confirmed.every((o) => o.status === 'confirmed')).toBe(true);
  });

  it("finds the account's confirmed orders placed since an instant, newest first (FE-20261128)", async () => {
    const account = ids.next<'Account'>();
    const [before, atSince, later, pending] = [0, 10, 20, 30].map((n) =>
      newOrder(account, T0.add({ minutes: 200 + n })),
    );
    for (const row of [before!, atSince!, later!, pending!]) {
      await value(market, () => repository.insert(market, row));
    }
    for (const row of [before!, atSince!, later!]) {
      const paid = {
        ...row,
        status: 'confirmed' as const,
        paymentState: 'captured' as const,
        stripePaymentIntentId: `pi_test_${row.id}`,
        confirmedAt: row.createdAt.add({ minutes: 1 }),
      };
      expect(await value(market, () => repository.save(market, paid))).toBe('saved');
    }
    const since = atSince!.createdAt;

    const found = await value(market, () => repository.findConfirmedSince(market, account, since));
    expect(found.map((o) => o.id)).toEqual([later!.id, atSince!.id]);
    expect(found[0]!.lines.length).toBeGreaterThan(0);
    // Another account's or another Market's orders are never found.
    expect(
      await value(market, () =>
        repository.findConfirmedSince(market, ids.next<'Account'>(), since),
      ),
    ).toEqual([]);
    expect(await value(other, () => repository.findConfirmedSince(other, account, since))).toEqual(
      [],
    );
  });

  it('finds the paid order of the same units past any number of later ones', async () => {
    const account = ids.next<'Account'>();
    const paidAt = (order: OrderState, minutes: number): OrderState => ({
      ...order,
      status: 'confirmed',
      paymentState: 'captured',
      stripePaymentIntentId: `pi_test_${order.id}`,
      confirmedAt: order.createdAt.add({ minutes }),
    });
    const place = async (order: OrderState, minutes: number | null) => {
      await value(market, () => repository.insert(market, order));
      if (minutes !== null) {
        const saved = await value(market, () => repository.save(market, paidAt(order, minutes)));
        expect(saved).toBe('saved');
      }
      return order;
    };
    const waiting = await place({ ...newOrder(), accountId: account }, null);
    const twin = newOrder();
    const sameUnits = twin.lines.map((line, index) => {
      const unit = waiting.lines[index]!;
      return { ...line, offerId: unit.offerId, variantId: unit.variantId };
    });
    const find = (target = market) => value(target, () => repository.findPaidTwin(target, waiting));
    const others = Array.from({ length: 21 }, () => ({
      ...newOrder(),
      accountId: account,
      createdAt: waiting.createdAt.add({ hours: 1 }),
    }));
    for (const order of others) await place(order, 1);
    // An earlier purchase of the same units, paid before this order was placed, is another purchase.
    const early = newOrder();
    const createdAt = waiting.createdAt.subtract({ hours: 48 });
    const earlyLines = early.lines.map((line, index) => {
      const { offerId, variantId } = waiting.lines[index]!;
      return { ...line, offerId, variantId };
    });
    await place({ ...early, accountId: account, createdAt, lines: earlyLines }, 1);
    expect(await find()).toBeNull();
    await place({ ...twin, accountId: account, lines: sameUnits }, 1);
    expect((await find())?.id).toBe(twin.id);
    expect(await find(other)).toBeNull();
  });

  describe('claimPayment: one payment of a cart at a time', () => {
    const held = async (account: Id<'Account'>, units?: OrderState) => {
      const base = { ...newOrder(), accountId: account };
      const order =
        units === undefined
          ? base
          : {
              ...base,
              lines: base.lines.map((line, index) => {
                const { offerId, variantId } = units.lines[index]!;
                return { ...line, offerId, variantId };
              }),
            };
      await value(market, () => repository.insert(market, order));
      const paid = {
        ...order,
        paymentState: 'authorised' as const,
        stripePaymentIntentId: `pi_${order.id.replaceAll('-', '')}`,
      };
      expect(await value(market, () => repository.save(market, paid))).toBe('saved');
      return (await value(market, () => repository.findById(market, order.id)))!;
    };
    const claim = (order: OrderState) =>
      value(market, () => repository.claimPayment(market, order, T0));

    it('lets exactly one of two payments through when they are confirmed at the same moment', async () => {
      for (let round = 0; round < 5; round += 1) {
        const account = ids.next<'Account'>();
        const first = await held(account);
        const second = await held(account, first);
        const kinds = (await Promise.all([claim(first), claim(second)])).map((c) => c.kind);
        expect(kinds.sort()).toEqual(['claimed', 'wait']);
      }
    });

    it('keeps the claim for its own order, and frees the cart when that order ends', async () => {
      const account = ids.next<'Account'>();
      const first = await held(account);
      const second = await held(account, first);
      const another = await held(account);
      expect(await claim(first)).toEqual({ kind: 'claimed' });
      expect(await claim(first)).toEqual({ kind: 'claimed' });
      expect(await claim(second)).toEqual({ kind: 'wait' });
      const claimedUnit = (units: OrderState['lines'], target = market) =>
        value(target, () => repository.hasClaimedUnit(target, account, units));
      expect(await claimedUnit(second.lines)).toBe(true);
      expect(await claimedUnit(another.lines)).toBe(false);
      expect(await claimedUnit(second.lines, other)).toBe(false);
      // Another cart of the same buyer waits for nobody.
      expect(await claim(another)).toEqual({ kind: 'claimed' });
      // The claim is no change of the order: the confirmation that follows still saves.
      const stored = await value(market, () => repository.findById(market, first.id));
      expect(stored!.version).toBe(first.version);

      await value(market, () =>
        repository.save(market, {
          ...first,
          status: 'cancelled',
          cancelReason: 'payment-failed',
          paymentState: 'voided',
          cancelledAt: T0,
        }),
      );
      expect(await claim(first)).toEqual({ kind: 'wait' });
      expect(await claim(second)).toEqual({ kind: 'claimed' });
    });

    it('finds the order that paid once the first is confirmed', async () => {
      const account = ids.next<'Account'>();
      const first = await held(account);
      const second = await held(account, first);
      await claim(first);
      await value(market, () =>
        repository.save(market, {
          ...first,
          status: 'confirmed',
          paymentState: 'captured',
          confirmedAt: first.createdAt.add({ minutes: 1 }),
        }),
      );
      const found = await claim(second);
      expect(found.kind === 'paid' && found.by.id).toBe(first.id);
    });

    it('never claims an order without a payment', async () => {
      const order = newOrder();
      await value(market, () => repository.insert(market, order));
      expect(await claim(order)).toEqual({ kind: 'wait' });
      await expect(
        sql.query('UPDATE ordering.orders SET payment_claimed_at = now() WHERE id = $1', [
          order.id,
        ]),
      ).rejects.toMatchObject({ code: CHECK });
    });
  });

  it("never shows another Market's order", async () => {
    const order = newOrder();
    await value(market, () => repository.insert(market, order));

    expect(await value(other, () => repository.findById(other, order.id))).toBeNull();
    const all = await value(other, () =>
      repository.listAll(other, filterOf(), { limit: 100, after: null }),
    );
    expect(all.some((o) => o.id === order.id)).toBe(false);
    const byReference = await value(other, () =>
      repository.listAll(other, filterOf({ reference: { kind: 'id', id: order.id } }), {
        limit: 100,
        after: null,
      }),
    );
    expect(byReference).toEqual([]);
    const before = await value(market, () => repository.countAll(market));
    await value(market, () => repository.insert(market, newOrder()));
    const after = await value(market, () => repository.countAll(market));
    const otherCounts = await value(other, () => repository.countAll(other));
    expect(after.pendingPayment).toBe(before.pendingPayment + 1);
    expect(await value(other, () => repository.countAll(other))).toEqual(otherCounts);
  });

  it('finds an order by its own id or by one of its seller order ids', async () => {
    const order = newOrder();
    const unrelated = newOrder();
    await value(market, () => repository.insert(market, order));
    await value(market, () => repository.insert(market, unrelated));
    const find = (reference: string) =>
      value(market, () =>
        repository.listAll(market, filterOf({ reference: { kind: 'id', id: reference } }), {
          limit: 100,
          after: null,
        }),
      );

    expect((await find(order.id)).map((o) => o.id)).toEqual([order.id]);
    expect((await find(order.sellerOrders[0]!.id)).map((o) => o.id)).toEqual([order.id]);
    expect(await find(ids.next<'Order'>())).toEqual([]);

    // A cursor and a reference together keep both: the reference is not replaced by the cursor.
    const [newer, older] = [order, unrelated].sort(
      (x, y) => Temporal.Instant.compare(y.createdAt, x.createdAt) || (x.id < y.id ? 1 : -1),
    );
    const afterNewer = { createdAt: newer!.createdAt, id: newer!.id };
    const both = (reference: string, after: typeof afterNewer | null) =>
      value(market, () =>
        repository.listAll(market, filterOf({ reference: { kind: 'id', id: reference } }), {
          limit: 100,
          after,
        }),
      ).then((rows) => rows.map((o) => o.id));
    expect(await both(older!.id, afterNewer)).toEqual([older!.id]);
    expect(await both(newer!.id, afterNewer)).toEqual([]);
  });

  it('stores the reference and the positions, and finds an order by its reference', async () => {
    const order = newOrder();
    const unrelated = newOrder();
    await value(market, () => repository.insert(market, order));
    await value(market, () => repository.insert(market, unrelated));
    const read = await value(market, () => repository.findById(market, order.id));
    expect(read?.reference).toBe(order.reference);
    expect(read?.sellerOrders.map((s) => s.position)).toEqual([1]);
    const find = (position: number | null) =>
      value(market, () =>
        repository.listAll(
          market,
          filterOf({ reference: { kind: 'reference', code: order.reference, position } }),
          { limit: 100, after: null },
        ),
      ).then((rows) => rows.map((o) => o.id));
    expect(await find(null)).toEqual([order.id]);
    expect(await find(1)).toEqual([order.id]);
    expect(await find(2)).toEqual([]);
    // Another Market never sees it.
    expect(
      await value(other, () =>
        repository.listAll(
          other,
          filterOf({ reference: { kind: 'reference', code: order.reference, position: null } }),
          { limit: 100, after: null },
        ),
      ),
    ).toEqual([]);
  });

  it('answers reference-taken, writing nothing, when the Market already has the reference', async () => {
    const first = newOrder();
    await value(market, () => repository.insert(market, first));
    const second = { ...newOrder(), reference: first.reference };
    expect(await value(market, () => repository.insert(market, second))).toBe('reference-taken');
    expect(await value(market, () => repository.findById(market, second.id))).toBeNull();
    // The unit stays usable: a fresh reference goes in, in the same unit.
    const again = await value(market, async () => {
      expect(await repository.insert(market, second)).toBe('reference-taken');
      return repository.insert(market, { ...second, reference: testReference() });
    });
    expect(again).toBe('inserted');
    // Another Market may hold the same code.
    const elsewhere = { ...newOrder(), marketId: other.marketId, reference: first.reference };
    expect(await value(other, () => repository.insert(other, elsewhere))).toBe('inserted');
  });

  it('refuses a malformed reference, a repeated one and two seller orders at one position', async () => {
    for (const bad of ['mp-lower', '7K3D9QXO', '7K3D9QX', null]) {
      expect(await rawOrder({ reference: bad })).toBe(bad === null ? '23502' : CHECK);
    }
    const reference = testReference();
    expect(await rawOrder({ reference })).toBeNull();
    expect(await rawOrder({ reference })).toBe(UNIQUE);
    const twice = newOrder();
    const part = twice.sellerOrders[0]!;
    const clash = {
      ...twice,
      sellerOrders: [
        part,
        { ...part, id: ids.next<'SellerOrder'>(), sellerId: ids.next<'Seller'>() },
      ],
    };
    await expect(value(market, () => repository.insert(market, clash))).rejects.toThrow(
      /seller_orders_market_id_order_id_position_key/,
    );
    // A position from 1 (CHECK).
    const zeroId = ids.next<'Order'>();
    const zeroPart = ids.next<'SellerOrder'>();
    await expect(
      value(market, () =>
        repository.insert(market, {
          ...twice,
          id: zeroId,
          reference: testReference(),
          stripeIdempotencyKey: `checkout-${zeroId}`,
          sellerOrders: [{ ...part, id: zeroPart, position: 0 }],
          lines: twice.lines.map((line) => ({
            ...line,
            id: ids.next<'OrderLine'>(),
            sellerOrderId: zeroPart,
          })),
        }),
      ),
    ).rejects.toThrow(/seller_orders_position_check/);
  });

  const rawOrder = async (overrides: Record<string, unknown>): Promise<string | null> => {
    const orderId = ids.next<'Order'>();
    const row: Record<string, unknown> = {
      id: orderId,
      market_id: market.marketId,
      tenant_id: market.tenantId,
      account_id: ids.next(),
      status: 'pending-payment',
      cancel_reason: null,
      payment_state: 'none',
      currency,
      total_amount: 2500,
      reservation_id: ids.next(),
      stripe_idempotency_key: `checkout-${orderId}`,
      payment_expires_at: T0.add({ minutes: 30 }).toString(),
      created_at: T0.toString(),
      version: 1,
      reference: testReference(),
      ...overrides,
    };
    const columns = Object.keys(row);
    try {
      await sql.query(
        `INSERT INTO ordering.orders (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(row),
      );
      return null;
    } catch (error) {
      return (error as { code?: string }).code ?? 'unknown';
    }
  };

  it('pages the admin list with a total, a sort and the filters', async () => {
    const seller = ids.next<'Seller'>();
    const day = T0.add({ hours: 24 * 400 });
    const rows = [0, 1, 2, 3, 4].map((n) => {
      const base = newOrder(ids.next<'Account'>(), day.add({ minutes: n }));
      return {
        ...base,
        // Only the last two are captured; only the first three carry the seller's part.
        paymentState: n >= 3 ? ('captured' as const) : base.paymentState,
        stripePaymentIntentId: n >= 3 ? `pi_${base.id}` : null,
        sellerOrders: base.sellerOrders.map((part) => ({
          ...part,
          sellerId: n < 3 ? seller : part.sellerId,
        })),
      };
    });
    for (const row of rows) await value(market, () => repository.insert(market, row));
    const window = { from: day, to: day.add({ hours: 1 }) };
    const page = (
      over: Partial<OrderFilter>,
      direction: 'asc' | 'desc',
      offset: number,
      n: number,
    ) =>
      value(market, () =>
        repository.pageAll(
          market,
          filterOf({ ...window, ...over }),
          { key: 'created', direction },
          offset,
          n,
        ),
      );
    const count = (over: Partial<OrderFilter>) =>
      value(market, () => repository.countMatching(market, filterOf({ ...window, ...over })));

    expect((await page({}, 'desc', 0, 2)).map((o) => o.id)).toEqual([rows[4]!.id, rows[3]!.id]);
    expect((await page({}, 'desc', 2, 2)).map((o) => o.id)).toEqual([rows[2]!.id, rows[1]!.id]);
    expect((await page({}, 'asc', 0, 2)).map((o) => o.id)).toEqual([rows[0]!.id, rows[1]!.id]);
    expect(await count({})).toBe(5);
    expect(await count({ sellerId: seller })).toBe(3);
    expect(await count({ sellerId: seller, fulfilment: 'delivered' })).toBe(0);
    expect(await count({ paymentState: 'captured' })).toBe(2);
    expect(await count({ from: day.add({ minutes: 2 }), to: day.add({ minutes: 4 }) })).toBe(2);
    expect(await count({ status: 'confirmed' })).toBe(0);
    // One customer's orders (the customer page's Orders tab): this account only.
    expect(await count({ accountId: rows[2]!.accountId })).toBe(1);
    expect(await count({ accountId: ids.next<'Account'>() })).toBe(0);
  });

  it('sorts the admin list by total and breaks a tie by id in the same direction', async () => {
    const day = T0.add({ hours: 24 * 500 });
    const priced = (n: number, amount: bigint) => {
      const base = newOrder(ids.next<'Account'>(), day.add({ minutes: n }));
      return {
        ...base,
        total: money(amount, currency),
        sellerOrders: base.sellerOrders.map((part) => ({
          ...part,
          subtotal: amount,
          total: amount,
        })),
        lines: base.lines.map((line) => ({
          ...line,
          unitPrice: money(amount / 2n, currency),
          lineAmount: amount,
        })),
      };
    };
    const rows = [priced(0, 1000n), priced(1, 3000n), priced(2, 3000n), priced(3, 2000n)];
    for (const row of rows) await value(market, () => repository.insert(market, row));
    const filter = filterOf({ from: day, to: day.add({ hours: 1 }) });
    const page = (direction: 'asc' | 'desc', offset = 0, n = 10) =>
      value(market, () =>
        repository.pageAll(market, filter, { key: 'total', direction }, offset, n),
      );
    const tied = [rows[1]!.id, rows[2]!.id].sort();

    expect((await page('desc')).map((o) => o.id)).toEqual([
      ...[...tied].reverse(),
      rows[3]!.id,
      rows[0]!.id,
    ]);
    expect((await page('asc')).map((o) => o.id)).toEqual([rows[0]!.id, rows[3]!.id, ...tied]);
    // A page boundary inside the tie neither repeats nor skips a row.
    expect((await page('desc', 0, 1)).map((o) => o.id)).toEqual([tied[1]]);
    expect((await page('desc', 1, 1)).map((o) => o.id)).toEqual([tied[0]]);
  });

  it('filters the admin list on a fulfilment step that some seller part has', async () => {
    const day = T0.add({ hours: 24 * 510 });
    const base = newOrder(ids.next<'Account'>(), day);
    const shipped = newOrder(ids.next<'Account'>(), day.add({ minutes: 1 }));
    for (const row of [base, shipped]) await value(market, () => repository.insert(market, row));
    // The part moves on through the fulfilment step, as the application does.
    await value(market, () =>
      repository.saveFulfilment(
        market,
        markShipped(
          shipped.sellerOrders[0]!,
          { carrier: 'Post', trackingRef: 'TRACK1' },
          day.add({ minutes: 5 }),
        )!,
        'to-ship',
      ),
    );
    const window = { from: day, to: day.add({ hours: 1 }) };
    const ids_ = (fulfilment: OrderFilter['fulfilment']) =>
      value(market, () =>
        repository.pageAll(
          market,
          filterOf({ ...window, fulfilment }),
          { key: 'created', direction: 'asc' },
          0,
          10,
        ),
      ).then((rows) => rows.map((o) => o.id));

    expect(await ids_('to-ship')).toEqual([base.id]);
    expect(await ids_('shipped')).toEqual([shipped.id]);
    expect(await ids_('delivered')).toEqual([]);
    expect(await ids_(null)).toEqual([base.id, shipped.id]);
    // The shipment stays out of the worker's queue for the tests that follow.
    await value(market, () =>
      repository.markInventoryRecorded(market, shipped.sellerOrders[0]!.id, day.add({ hours: 2 })),
    );
  });

  it('filters the admin list on the customers and sellers a free-text search resolved to', async () => {
    const day = T0.add({ hours: 24 * 520 });
    const mine = newOrder(ids.next<'Account'>(), day);
    const theirs = newOrder(ids.next<'Account'>(), day.add({ minutes: 1 }));
    const bySeller = newOrder(ids.next<'Account'>(), day.add({ minutes: 2 }));
    for (const row of [mine, theirs, bySeller]) {
      await value(market, () => repository.insert(market, row));
    }
    const window = { from: day, to: day.add({ hours: 1 }) };
    const found = (parties: OrderFilter['parties']) =>
      value(market, () =>
        repository.pageAll(
          market,
          filterOf({ ...window, parties }),
          { key: 'created', direction: 'asc' },
          0,
          10,
        ),
      ).then((rows) => rows.map((o) => o.id));
    const count = (parties: OrderFilter['parties']) =>
      value(market, () => repository.countMatching(market, filterOf({ ...window, parties })));

    expect(await found({ accountIds: [mine.accountId], sellerIds: [] })).toEqual([mine.id]);
    expect(
      await found({
        accountIds: [theirs.accountId],
        sellerIds: [bySeller.sellerOrders[0]!.sellerId],
      }),
    ).toEqual([theirs.id, bySeller.id]);
    // Nothing resolved keeps nothing; no search keeps everything.
    expect(await found({ accountIds: [], sellerIds: [] })).toEqual([]);
    expect(await count({ accountIds: [], sellerIds: [] })).toBe(0);
    expect(await found(null)).toEqual([mine.id, theirs.id, bySeller.id]);
    expect(await count({ accountIds: [mine.accountId], sellerIds: [] })).toBe(1);
    // Together with another filter, both must hold.
    expect(
      await value(market, () =>
        repository.pageAll(
          market,
          filterOf({
            ...window,
            sellerId: bySeller.sellerOrders[0]!.sellerId,
            parties: { accountIds: [mine.accountId], sellerIds: [] },
          }),
          { key: 'created', direction: 'asc' },
          0,
          10,
        ),
      ),
    ).toEqual([]);
  });

  it('refuses what the application never writes', async () => {
    const key = `checkout-${ids.next<'Order'>()}`;
    expect(await rawOrder({ stripe_idempotency_key: key })).toBeNull();
    expect(await rawOrder({ stripe_idempotency_key: key })).toBe(UNIQUE);
    const session = `cs_test_${ids.next<'Order'>()}`;
    expect(await rawOrder({ stripe_session_id: session })).toBeNull();
    expect(await rawOrder({ stripe_session_id: session })).toBe(UNIQUE);
    // A confirmed order needs its time, a cancelled one its reason; a total is positive.
    expect(await rawOrder({ status: 'confirmed', payment_state: 'captured' })).toBe(CHECK);
    // Money from nowhere: neither a PaymentIntent nor credit for the whole total.
    const taken = { status: 'cancelled', cancelled_at: new Date(), payment_state: 'captured' };
    expect(await rawOrder({ ...taken, cancel_reason: 'payment-failed' })).toBe(CHECK);
    expect(await rawOrder({ status: 'cancelled', cancelled_at: T0.toString() })).toBe(CHECK);
    expect(await rawOrder({ status: 'pending-payment', cancel_reason: 'expired' })).toBe(CHECK);
    expect(await rawOrder({ total_amount: 0 })).toBe(CHECK);
    // A confirmed order is captured; a cancelled one never keeps an open authorisation.
    expect(
      await rawOrder({
        status: 'confirmed',
        payment_state: 'authorised',
        confirmed_at: T0.toString(),
      }),
    ).toBe(CHECK);
    expect(
      await rawOrder({
        status: 'cancelled',
        cancel_reason: 'superseded',
        cancelled_at: T0.toString(),
        payment_state: 'authorised',
      }),
    ).toBe(CHECK);
    expect(await rawOrder({ payment_state: 'refunded' })).toBe(CHECK);
    expect(await rawOrder({ currency: 'aud' })).toBe(CHECK);
  });

  it('keeps the seller order and line sums consistent in the database', async () => {
    const order = newOrder();
    await value(market, () => repository.insert(market, order));
    const seller = order.sellerOrders[0]!;
    const line = order.lines[0]!;
    const attempt = (statement: string, params: unknown[]) =>
      sql.query(statement, params).then(
        () => null,
        (error: { code?: string }) => error.code ?? 'unknown',
      );

    expect(
      await attempt(
        `INSERT INTO ordering.seller_orders (id, market_id, tenant_id, order_id, seller_id, position, subtotal_amount, shipping_amount, total_amount, fulfilment, ledger_state, delivery_method)
         VALUES ($1, $2, $3, $4, $5, 2, 100, 0, 1, 'to-ship', 'pending', 'instant')`,
        [ids.next(), market.marketId, market.tenantId, order.id, ids.next()],
      ),
    ).toBe(CHECK);
    expect(
      await attempt(
        `INSERT INTO ordering.order_lines (id, market_id, tenant_id, order_id, seller_order_id, offer_id, variant_id, quantity, unit_amount, line_amount, tax_inclusive, reservation_line_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 3, 100, 1, true, $8)`,
        [
          ids.next(),
          market.marketId,
          market.tenantId,
          order.id,
          seller.id,
          line.offerId,
          ids.next(),
          ids.next(),
        ],
      ),
    ).toBe(CHECK);
  });

  it('keeps the exclusive seller and the rate reason of a line (customers phase 4b)', async () => {
    const base = newOrder();
    const order = {
      ...base,
      lines: base.lines.map((line) => ({
        ...line,
        commissionRateBps: 750,
        commissionRateReason: 'exclusive' as const,
        exclusiveSeller: true,
        commissionStandardRateBps: 1500,
        commissionCategoryDifferenceBps: -300,
      })),
    };
    await value(market, () => repository.insert(market, order));
    expect(await value(market, () => repository.findById(market, order.id))).toEqual(order);

    const seller = order.sellerOrders[0]!;
    const line = order.lines[0]!;
    const insertLine = (
      reason: string,
      exclusive: boolean,
      rate: number | null,
      standard: number | null = null,
    ) =>
      sql
        .query(
          `INSERT INTO ordering.order_lines (id, market_id, tenant_id, order_id, seller_order_id, offer_id, variant_id, quantity, unit_amount, line_amount, tax_inclusive, reservation_line_id, commission_rate_bps, commission_rate_reason, exclusive_seller, commission_standard_rate_bps)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 1, 100, 100, true, $8, $9, $10, $11, $12)`,
          [
            ids.next(),
            market.marketId,
            market.tenantId,
            order.id,
            seller.id,
            line.offerId,
            ids.next(),
            ids.next(),
            rate,
            reason,
            exclusive,
            standard,
          ],
        )
        .then(
          () => null,
          (error: { code?: string }) => error.code ?? 'unknown',
        );
    // A lowered rate only on a line of the buyer's exclusive seller, with a frozen rate.
    expect(await insertLine('exclusive', false, 750)).toBe(CHECK);
    expect(await insertLine('exclusive', true, null)).toBe(CHECK);
    expect(await insertLine('lowered', true, 750)).toBe(CHECK);
    // The standard rate only on a lowered line, never below its rate (savings follow-up).
    expect(await insertLine('standard', true, 1500, 1500)).toBe(CHECK);
    expect(await insertLine('exclusive', true, 750, 700)).toBe(CHECK);
    expect(await insertLine('exclusive', true, 750, 3001)).toBe(CHECK);
    expect(await insertLine('exclusive', true, 750, 1500)).toBeNull();
  });

  it('round-trips the discounts of a line and a seller order, and keeps them consistent (package T2)', async () => {
    const plain = newOrder();
    const [seller] = plain.sellerOrders;
    const [line] = plain.lines;
    const order = {
      ...plain,
      total: money(2200n + 450n, currency),
      sellerOrders: [
        {
          ...seller!,
          shipping: 500n,
          discount: 300n,
          shippingDiscount: 50n,
          freeDeliveryReason: 'threshold' as const,
          total: 2650n,
        },
      ],
      lines: [
        { ...line!, discountAmount: 300n, discountSellerShare: 200n, discountPlatformShare: 100n },
      ],
    };
    await value(market, () => repository.insert(market, order));
    expect(await value(market, () => repository.findById(market, order.id))).toEqual(order);

    const attempt = (statement: string, params: unknown[]) =>
      sql.query(statement, params).then(
        () => null,
        (error: { code?: string }) => error.code ?? 'unknown',
      );
    // The application role inserts lines and seller orders and never changes their amounts, so
    // each check is tried on a new row of the order.
    const insertLine = (amount: number, sellerShare: number, platformShare: number) =>
      attempt(
        `INSERT INTO ordering.order_lines (id, market_id, tenant_id, order_id, seller_order_id, offer_id, variant_id, quantity, unit_amount, line_amount, tax_inclusive, reservation_line_id, discount_amount, discount_seller_share, discount_platform_share)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 2, 1250, 2500, true, $8, $9, $10, $11)`,
        [
          ids.next(),
          market.marketId,
          market.tenantId,
          order.id,
          seller!.id,
          ids.next(),
          ids.next(),
          ids.next(),
          amount,
          sellerShare,
          platformShare,
        ],
      );
    let position = 1;
    const insertSeller = (discount: number, shippingDiscount: number, total: number) =>
      attempt(
        `INSERT INTO ordering.seller_orders (id, market_id, tenant_id, order_id, seller_id, position, subtotal_amount, shipping_amount, discount_amount, shipping_discount_amount, total_amount, fulfilment, ledger_state, delivery_method)
         VALUES ($1, $2, $3, $4, $5, $9, 2500, 500, $6, $7, $8, 'to-ship', 'pending', 'instant')`,
        [
          ids.next(),
          market.marketId,
          market.tenantId,
          order.id,
          ids.next(),
          discount,
          shippingDiscount,
          total,
          (position += 1),
        ],
      );
    expect(await insertLine(300, 200, 100)).toBeNull();
    expect(await insertSeller(300, 50, 2650)).toBeNull();
    // The shares add up to the discount, none is negative, and no line is discounted below zero.
    expect(await insertLine(300, 250, 100)).toBe(CHECK);
    expect(await insertLine(300, -100, 400)).toBe(CHECK);
    expect(await insertLine(2600, 2600, 0)).toBe(CHECK);
    // A seller order's discounts stay within its goods and its delivery, and its total covers them.
    expect(await insertSeller(2501, 0, 500)).toBe(CHECK);
    expect(await insertSeller(0, 501, 2500)).toBe(CHECK);
    expect(await insertSeller(-1, 0, 3001)).toBe(CHECK);
    expect(await insertSeller(300, 50, 2649)).toBe(CHECK);
    // A checkout abandoned because its discounts moved is a cancel reason of its own.
    expect(
      await attempt(
        `UPDATE ordering.orders SET status = 'cancelled', cancel_reason = 'discount-changed', cancelled_at = now() WHERE id = $1`,
        [order.id],
      ),
    ).toBeNull();
  });

  it('allows the same free delivery reasons in promotions, in ordering and in the CHECK', async () => {
    // A Record needs every ordering reason and refuses any other, so this list cannot drift from the type.
    const orderingReasons: Record<FreeDeliveryReason, true> = {
      threshold: true,
      offer: true,
      both: true,
    };
    const { rows } = await owner.query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
       WHERE conname = 'seller_orders_free_delivery_reason_check'
         AND conrelid = 'ordering.seller_orders'::regclass`,
    );
    const inCheck = [...rows[0]!.definition.matchAll(/'([^']+)'::text/g)].map((match) => match[1]);
    const promotions = [...FREE_DELIVERY_REASONS].sort();
    expect(Object.keys(orderingReasons).sort()).toEqual(promotions);
    expect(inCheck.sort()).toEqual(promotions);
  });

  it('takes a free delivery reason only of its list, and only with a delivery discount (delivery cost report PR 1.1)', async () => {
    const order = newOrder();
    await value(market, () => repository.insert(market, order));
    let position = 1;
    const insertSeller = (shippingDiscount: number, reason: string | null) =>
      sql
        .query(
          `INSERT INTO ordering.seller_orders (id, market_id, tenant_id, order_id, seller_id, position, subtotal_amount, shipping_amount, shipping_discount_amount, free_delivery_reason, total_amount, fulfilment, ledger_state, delivery_method)
           VALUES ($1, $2, $3, $4, $5, $6, 2500, 500, $7, $8, 3000, 'to-ship', 'pending', 'instant')`,
          [
            ids.next(),
            market.marketId,
            market.tenantId,
            order.id,
            ids.next(),
            (position += 1),
            shippingDiscount,
            reason,
          ],
        )
        .then(
          () => null,
          (error: { code?: string }) => error.code ?? 'unknown',
        );
    for (const reason of ['threshold', 'offer', 'both']) {
      expect(await insertSeller(500, reason)).toBeNull();
    }
    // A discount without a reason is an order placed before it was recorded.
    expect(await insertSeller(500, null)).toBeNull();
    expect(await insertSeller(0, null)).toBeNull();
    expect(await insertSeller(0, 'threshold')).toBe(CHECK);
    expect(await insertSeller(500, 'membership')).toBe(CHECK);
    expect(await insertSeller(500, '')).toBe(CHECK);
  });

  it('keeps the rule the tax of a discount the platform pays was worked out under', async () => {
    const stored = async (order: OrderState) => {
      await value(market, () => repository.insert(market, order));
      return (await value(market, () => repository.findById(market, order.id)))
        ?.platformDiscountTax;
    };
    for (const rule of PLATFORM_DISCOUNT_TAX) {
      expect(await stored({ ...newOrder(), platformDiscountTax: rule })).toBe(rule);
    }
    const plain = newOrder();
    expect(await stored(plain)).toBeUndefined();
    await expect(
      owner.query(`UPDATE ordering.orders SET platform_discount_tax = 'maybe' WHERE id = $1`, [
        plain.id,
      ]),
    ).rejects.toMatchObject({ code: CHECK });
  });

  it('keeps the tax on the commission as placed, whole and only of a registered Mondapac', async () => {
    const registered = () => ({
      ...newOrder(),
      platformRegistered: true,
      platformRegistrationPeriodId: ids.next<'TaxOwnRegistration'>(),
    });
    for (const commissionTax of [
      { rateBps: 1000, method: 'on-top' as const },
      { rateBps: 0, method: 'included' as const },
    ]) {
      const order: OrderState = { ...registered(), commissionTax };
      await value(market, () => repository.insert(market, order));
      expect(await value(market, () => repository.findById(market, order.id))).toEqual(order);
    }
    const plain = registered();
    await value(market, () => repository.insert(market, plain));
    expect(
      (await value(market, () => repository.findById(market, plain.id)))?.commissionTax,
    ).toBeUndefined();
    const refused = (client: Client, set: string, id: string) =>
      client.query(`UPDATE ordering.orders SET ${set} WHERE id = $1`, [id]).then(
        () => 'allowed',
        (error: { code?: string }) => error.code,
      );
    const both = (rateBps: number, method: string) =>
      `commission_tax_rate_bps = ${rateBps}, commission_tax_method = '${method}'`;
    for (const set of [
      'commission_tax_rate_bps = 1000',
      "commission_tax_method = 'on-top'",
      both(1000, 'other'),
      both(-1, 'on-top'),
      both(5001, 'on-top'),
    ]) {
      expect(await refused(owner, set, plain.id)).toBe(CHECK);
    }
    // Never on an order placed while Mondapac was not registered, or unknown.
    const unknown = newOrder();
    await value(market, () => repository.insert(market, unknown));
    expect(await refused(owner, both(1000, 'on-top'), unknown.id)).toBe(CHECK);
    // The application cannot add one to a placed order.
    expect(await refused(sql, both(1000, 'on-top'), plain.id)).toBe('42501');
  });

  it("lists the Market's expired unpaid orders for the safety sweep, oldest expiry first (package T2)", async () => {
    // Older than any other order of the file, so they lead the list.
    const at = T0.subtract({ hours: 24 * 300 });
    const older = newOrder(ids.next<'Account'>(), at);
    const newer = newOrder(ids.next<'Account'>(), at.add({ minutes: 5 }));
    const held = { ...newOrder(ids.next<'Account'>(), at), paymentState: 'authorised' as const };
    const fresh = newOrder(ids.next<'Account'>(), at.add({ hours: 5 }));
    for (const order of [newer, older, held, fresh]) {
      await value(market, () => repository.insert(market, order));
    }
    const before = at.add({ hours: 1 });
    const listed = await value(market, () => repository.findExpiredUnpaid(market, before, 100));
    const mine = new Set<string>([older.id, newer.id, held.id, fresh.id]);
    // Unpaid only (a payment held is never listed), expired before the instant, oldest first.
    expect(listed.filter((id) => mine.has(id))).toEqual([older.id, newer.id]);
    expect(await value(market, () => repository.findExpiredUnpaid(market, before, 1))).toHaveLength(
      1,
    );
  });

  it('lets the application role change an order but never delete one', async () => {
    const order = newOrder();
    await value(market, () => repository.insert(market, order));
    const attempt = (statement: string) =>
      sql.query(statement).then(
        () => 'allowed',
        (error: { code?: string }) => error.code,
      );

    expect(await attempt(`DELETE FROM ordering.orders WHERE id = '${order.id}'`)).toBe('42501');
    expect(await attempt(`DELETE FROM ordering.order_lines WHERE order_id = '${order.id}'`)).toBe(
      '42501',
    );
    expect(
      await attempt(`UPDATE ordering.orders SET total_amount = 1 WHERE id = '${order.id}'`),
    ).toBe('42501');
  });

  const paidOrder = async (): Promise<OrderState> => {
    const order = newOrder();
    await value(market, () => repository.insert(market, order));
    const paid = {
      ...order,
      status: 'confirmed' as const,
      paymentState: 'captured' as const,
      stripePaymentIntentId: `pi_test_${order.id}`,
      confirmedAt: T0.add({ minutes: 5 }),
    };
    await value(market, () => repository.save(market, paid));
    return paid;
  };

  it('moves a seller order forward once and refuses a stale step', async () => {
    const paid = await paidOrder();
    const seller = paid.sellerOrders[0]!;
    const shipped = markShipped(
      seller,
      { carrier: 'Australia Post', trackingRef: 'AP1' },
      T0.add({ hours: 1 }),
    )!;
    const delivered = markDelivered(shipped, T0.add({ hours: 5 }))!;

    expect(await value(market, () => repository.saveFulfilment(market, shipped, 'to-ship'))).toBe(
      'saved',
    );
    expect(await value(market, () => repository.saveFulfilment(market, shipped, 'to-ship'))).toBe(
      'stale',
    );
    expect(await value(market, () => repository.saveFulfilment(market, delivered, 'shipped'))).toBe(
      'saved',
    );

    const read = await value(market, () =>
      repository.findForSeller(market, seller.sellerId, seller.id),
    );
    expect(read?.sellerOrder).toMatchObject({
      fulfilment: 'delivered',
      carrier: 'Australia Post',
      trackingRef: 'AP1',
    });
    expect(read?.orderId).toBe(paid.id);
    expect(read?.lines).toHaveLength(1);
    // The seller's page opens the order's sealed address under the customer's account.
    expect(read?.accountId).toBe(paid.accountId);
    expect(read?.shipToSealed).toBe(paid.shipToSealed);
  });

  it("answers the customer account of a seller's own paid seller orders only", async () => {
    const paid = await paidOrder();
    const unpaid = newOrder();
    await value(market, () => repository.insert(market, unpaid));
    const seller = paid.sellerOrders[0]!;
    const unpaidSeller = unpaid.sellerOrders[0]!;

    const own = await value(market, () =>
      repository.customerAccountsForSeller(market, seller.sellerId, [seller.id, unpaidSeller.id]),
    );
    const foreign = await value(market, () =>
      repository.customerAccountsForSeller(market, ids.next<'Seller'>(), [seller.id]),
    );
    const elsewhere = await value(other, () =>
      repository.customerAccountsForSeller(other, seller.sellerId, [seller.id]),
    );

    expect([...own]).toEqual([[seller.id, paid.accountId]]);
    expect(foreign.size).toBe(0);
    expect(elsewhere.size).toBe(0);
    expect(
      await value(market, () => repository.customerAccountsForSeller(market, seller.sellerId, [])),
    ).toEqual(new Map());
  });

  it("answers the account's own delivered seller orders only, newest delivery first", async () => {
    const accountId = ids.next<'Account'>();
    const insertDelivered = async (hoursAgo: number, deliver: boolean, owner = accountId) => {
      const order = newOrder(owner, T0.add({ hours: -hoursAgo - 10 }));
      await value(market, () => repository.insert(market, order));
      await value(market, () =>
        repository.save(market, {
          ...order,
          status: 'confirmed',
          paymentState: 'captured',
          stripePaymentIntentId: `pi_test_${order.id}`,
          confirmedAt: T0.add({ hours: -hoursAgo - 9 }),
        }),
      );
      const seller = order.sellerOrders[0]!;
      if (deliver) {
        const shipped = markShipped(
          seller,
          { carrier: 'Australia Post', trackingRef: null },
          T0.add({ hours: -hoursAgo - 2 }),
        )!;
        await value(market, () => repository.saveFulfilment(market, shipped, 'to-ship'));
        await value(market, () =>
          repository.saveFulfilment(
            market,
            markDelivered(shipped, T0.add({ hours: -hoursAgo }))!,
            'shipped',
          ),
        );
      }
      return order;
    };
    const recent = await insertDelivered(5, true);
    const older = await insertDelivered(50, true);
    await insertDelivered(1, false);
    const pending = newOrder(accountId);
    await value(market, () => repository.insert(market, pending));
    await insertDelivered(2, true, ids.next<'Account'>());

    const all = await value(market, () =>
      repository.deliveredSellerOrdersOf(market, accountId, {
        deliveredSince: T0.add({ hours: -100 }),
        sellerOrderId: null,
        limit: 10,
      }),
    );
    expect(all.map((row) => row.sellerOrderId)).toEqual([
      recent.sellerOrders[0]!.id,
      older.sellerOrders[0]!.id,
    ]);
    expect(all[0]).toMatchObject({
      sellerId: recent.sellerOrders[0]!.sellerId,
      offerIds: [recent.lines[0]!.offerId],
    });

    const recentOnly = await value(market, () =>
      repository.deliveredSellerOrdersOf(market, accountId, {
        deliveredSince: T0.add({ hours: -10 }),
        sellerOrderId: null,
        limit: 10,
      }),
    );
    expect(recentOnly.map((row) => row.sellerOrderId)).toEqual([recent.sellerOrders[0]!.id]);

    const one = await value(market, () =>
      repository.deliveredSellerOrdersOf(market, accountId, {
        deliveredSince: T0.add({ hours: -100 }),
        sellerOrderId: older.sellerOrders[0]!.id,
        limit: 10,
      }),
    );
    expect(one.map((row) => row.sellerOrderId)).toEqual([older.sellerOrders[0]!.id]);

    // Another account, another Market, a limit, and a seller order that is not delivered.
    const foreign = await value(market, () =>
      repository.deliveredSellerOrdersOf(market, ids.next<'Account'>(), {
        deliveredSince: T0.add({ hours: -100 }),
        sellerOrderId: recent.sellerOrders[0]!.id,
        limit: 10,
      }),
    );
    const elsewhere = await value(other, () =>
      repository.deliveredSellerOrdersOf(other, accountId, {
        deliveredSince: T0.add({ hours: -100 }),
        sellerOrderId: null,
        limit: 10,
      }),
    );
    const limited = await value(market, () =>
      repository.deliveredSellerOrdersOf(market, accountId, {
        deliveredSince: T0.add({ hours: -100 }),
        sellerOrderId: null,
        limit: 1,
      }),
    );
    expect(foreign).toEqual([]);
    expect(elsewhere).toEqual([]);
    expect(limited).toHaveLength(1);
  });

  it('shows a seller only its own paid seller orders, newest payment first', async () => {
    const paid = await paidOrder();
    const unpaid = newOrder();
    await value(market, () => repository.insert(market, unpaid));
    const seller = paid.sellerOrders[0]!;
    const unpaidSeller = unpaid.sellerOrders[0]!;

    const own = await value(market, () =>
      repository.listForSeller(
        market,
        seller.sellerId,
        { fulfilment: null, from: null, to: null },
        { limit: 10, after: null },
      ),
    );
    const toShip = await value(market, () =>
      repository.listForSeller(
        market,
        seller.sellerId,
        { fulfilment: 'to-ship', from: null, to: null },
        { limit: 10, after: null },
      ),
    );
    const shipped = await value(market, () =>
      repository.listForSeller(
        market,
        seller.sellerId,
        { fulfilment: 'shipped', from: null, to: null },
        { limit: 10, after: null },
      ),
    );
    const foreign = await value(market, () =>
      repository.findForSeller(market, ids.next<'Seller'>(), seller.id),
    );
    const notPaid = await value(market, () =>
      repository.findForSeller(market, unpaidSeller.sellerId, unpaidSeller.id),
    );
    const elsewhere = await value(other, () =>
      repository.findForSeller(other, seller.sellerId, seller.id),
    );

    expect(own.map((r) => r.sellerOrder.id)).toEqual([seller.id]);
    expect(toShip.map((r) => r.sellerOrder.id)).toEqual([seller.id]);
    expect(shipped).toEqual([]);
    expect(await value(market, () => repository.countForSeller(market, seller.sellerId))).toEqual({
      toShip: 1,
      awaitingAcceptance: 1,
      preparing: 0,
      ready: 0,
      cancelled: 0,
      shipped: 0,
      delivered: 0,
    });
    expect(
      await value(market, () => repository.countForSeller(market, unpaidSeller.sellerId)),
    ).toEqual({
      toShip: 0,
      awaitingAcceptance: 0,
      preparing: 0,
      ready: 0,
      cancelled: 0,
      shipped: 0,
      delivered: 0,
    });
    expect(foreign).toBeNull();
    expect(notPaid).toBeNull();
    expect(elsewhere).toBeNull();
  });

  it('keeps an admin-cancelled seller order out of To ship and its count, but under All', async () => {
    const paid = await paidOrder();
    const seller = paid.sellerOrders[0]!;
    await value(market, () => repository.markCancelled(market, paid.id, T0));
    const list = (fulfilment: 'to-ship' | null) =>
      value(market, () =>
        repository.listForSeller(
          market,
          seller.sellerId,
          { fulfilment, from: null, to: null },
          { limit: 10, after: null },
        ),
      );

    expect((await list('to-ship')).map((r) => r.sellerOrder.id)).toEqual([]);
    expect((await list(null)).map((r) => r.sellerOrder.id)).toEqual([seller.id]);
    expect(await value(market, () => repository.countForSeller(market, seller.sellerId))).toEqual({
      toShip: 0,
      awaitingAcceptance: 0,
      preparing: 0,
      ready: 0,
      cancelled: 1,
      shipped: 0,
      delivered: 0,
    });
  });

  it("pages a seller's paid seller orders by offset with a total, a date range and a sort", async () => {
    const mine = ids.next<'Seller'>();
    const rival = ids.next<'Seller'>();
    const day = T0.add({ hours: 24 * 600 });
    const paidFor = async (
      seller: Id<'Seller'>,
      paidAt: Temporal.Instant,
      amount: bigint,
      owner: MarketContext = market,
    ) => {
      const base = newOrder(ids.next<'Account'>(), paidAt.add({ minutes: -10 }));
      const order: OrderState = {
        ...base,
        marketId: owner.marketId,
        total: money(amount, currency),
        sellerOrders: base.sellerOrders.map((part) => ({
          ...part,
          sellerId: seller,
          position: 1,
          subtotal: amount,
          total: amount,
        })),
        lines: base.lines.map((line) => ({
          ...line,
          unitPrice: money(amount / 2n, currency),
          lineAmount: amount,
        })),
      };
      await value(owner, () => repository.insert(owner, order));
      await value(owner, () =>
        repository.save(owner, {
          ...order,
          status: 'confirmed',
          paymentState: 'captured',
          stripePaymentIntentId: `pi_test_${order.id}`,
          confirmedAt: paidAt,
        }),
      );
      return order.sellerOrders[0]!;
    };
    // Mine: 4 paid parts with distinct payment times; two share a total. A rival shop in the same
    // Market and one more paid part of mine in another Market must never show up.
    const parts = [
      await paidFor(mine, day.add({ minutes: 0 }), 1000n),
      await paidFor(mine, day.add({ minutes: 1 }), 3000n),
      await paidFor(mine, day.add({ minutes: 2 }), 3000n),
      await paidFor(mine, day.add({ minutes: 3 }), 2000n),
    ];
    await paidFor(rival, day.add({ minutes: 1 }), 3000n);
    await paidFor(mine, day.add({ minutes: 1 }), 3000n, other);
    // An unpaid part of mine is not listed either.
    const unpaid = newOrder(ids.next<'Account'>(), day);
    await value(market, () =>
      repository.insert(market, {
        ...unpaid,
        sellerOrders: unpaid.sellerOrders.map((part) => ({ ...part, sellerId: mine })),
      }),
    );

    const all = { fulfilment: null, from: null, to: null } as const;
    const window = { ...all, from: day, to: day.add({ hours: 1 }) };
    const idsOf = (filter: SellerOrderFilter, sort: SellerOrderSort, offset = 0, limit = 10) =>
      value(market, () => repository.pageForSeller(market, mine, filter, sort, offset, limit)).then(
        (rows) => rows.map((r) => r.sellerOrder.id),
      );
    const tied = [parts[1]!.id, parts[2]!.id].sort();

    // Paid time: the whole shop, none of the rival's, and a page edge is exact.
    expect(await idsOf(window, { key: 'paid', direction: 'desc' })).toEqual([
      parts[3]!.id,
      parts[2]!.id,
      parts[1]!.id,
      parts[0]!.id,
    ]);
    expect(await idsOf(window, { key: 'paid', direction: 'asc' }, 1, 2)).toEqual([
      parts[1]!.id,
      parts[2]!.id,
    ]);
    // Total: a tie breaks on the id in the same direction, and a page edge inside it is exact.
    expect(await idsOf(window, { key: 'total', direction: 'desc' })).toEqual([
      ...[...tied].reverse(),
      parts[3]!.id,
      parts[0]!.id,
    ]);
    expect(await idsOf(window, { key: 'total', direction: 'asc' })).toEqual([
      parts[0]!.id,
      parts[3]!.id,
      ...tied,
    ]);
    expect(await idsOf(window, { key: 'total', direction: 'desc' }, 0, 1)).toEqual([tied[1]]);
    expect(await idsOf(window, { key: 'total', direction: 'desc' }, 1, 1)).toEqual([tied[0]]);
    // The range is half open on the payment time.
    const range = (from: Temporal.Instant | null, to: Temporal.Instant | null) =>
      idsOf({ ...all, from, to }, { key: 'paid', direction: 'asc' });
    expect(await range(day.add({ minutes: 1 }), day.add({ minutes: 3 }))).toEqual([
      parts[1]!.id,
      parts[2]!.id,
    ]);
    expect(await range(day.add({ minutes: 4 }), null)).toEqual([]);
    expect(await range(null, day)).toEqual([]);
    // The totals behind the page numbers follow the same filter, per shop and per Market.
    const count = (filter: SellerOrderFilter, owner: MarketContext = market, id = mine) =>
      value(owner, () => repository.countMatchingForSeller(owner, id, filter));
    expect(await count(window)).toBe(4);
    expect(await count({ ...window, fulfilment: 'shipped' })).toBe(0);
    expect(await count({ ...window, fulfilment: 'to-ship' })).toBe(4);
    expect(await count(window, market, rival)).toBe(1);
    expect(await count(window, other)).toBe(1);
    // An exact reference: the seller order's own id or its order id; another shop's id finds none.
    expect(
      await idsOf(
        { ...window, reference: { kind: 'id', id: parts[2]!.id } },
        { key: 'paid', direction: 'asc' },
      ),
    ).toEqual([parts[2]!.id]);
    const orderIdOf = await value(market, () =>
      repository.listForSeller(market, mine, window, { limit: 10, after: null }),
    ).then((rows) => rows.find((r) => r.sellerOrder.id === parts[1]!.id)!.orderId);
    expect(
      await idsOf(
        { ...window, reference: { kind: 'id', id: orderIdOf } },
        { key: 'paid', direction: 'asc' },
      ),
    ).toEqual([parts[1]!.id]);
    expect(await count({ ...window, reference: { kind: 'id', id: orderIdOf } })).toBe(1);
    expect(await count({ ...window, reference: { kind: 'id', id: parts[2]!.id } })).toBe(1);
    expect(
      await count({ ...window, reference: { kind: 'id', id: parts[2]!.id } }, market, rival),
    ).toBe(0);
    // The cursor list takes the same range.
    const cursorList = await value(market, () =>
      repository.listForSeller(
        market,
        mine,
        { ...all, from: day.add({ minutes: 2 }), to: day.add({ hours: 1 }) },
        { limit: 10, after: null },
      ),
    );
    expect(cursorList.map((r) => r.sellerOrder.id)).toEqual([parts[3]!.id, parts[2]!.id]);
    // A cursor and a reference together keep both (the cursor does not replace the reference).
    const afterNewest = await value(market, () =>
      repository.listForSeller(market, mine, all, { limit: 1, after: null }),
    ).then((rows) => ({ confirmedAt: rows[0]!.confirmedAt, id: rows[0]!.sellerOrder.id }));
    const withCursor = (reference: string) =>
      value(market, () =>
        repository.listForSeller(
          market,
          mine,
          { ...window, reference: { kind: 'id', id: reference } },
          { limit: 10, after: afterNewest },
        ),
      ).then((rows) => rows.map((r) => r.sellerOrder.id));
    expect(await withCursor(parts[2]!.id)).toEqual([parts[2]!.id]);
    expect(await withCursor(afterNewest.id)).toEqual([]);
  });

  it('queues shipped orders for inventory once and marks them recorded', async () => {
    const paid = await paidOrder();
    const seller = paid.sellerOrders[0]!;
    const shipped = markShipped(
      seller,
      { carrier: 'Post', trackingRef: null },
      T0.add({ hours: 1 }),
    )!;
    await value(market, () => repository.saveFulfilment(market, shipped, 'to-ship'));

    const queued = await value(market, () => repository.findUnrecordedShipments(market, 500));
    expect(queued.some((r) => r.sellerOrder.id === seller.id)).toBe(true);

    await value(market, () =>
      repository.markInventoryRecorded(market, seller.id, T0.add({ hours: 2 })),
    );
    await value(market, () =>
      repository.markInventoryRecorded(market, seller.id, T0.add({ hours: 3 })),
    );
    const after = await value(market, () => repository.findUnrecordedShipments(market, 500));
    const read = await value(market, () =>
      repository.findForSeller(market, seller.sellerId, seller.id),
    );

    expect(after.some((r) => r.sellerOrder.id === seller.id)).toBe(false);
    expect(read?.sellerOrder.inventoryRecordedAt?.toString()).toBe(T0.add({ hours: 2 }).toString());
  });

  it('hands the frozen tax on the commission to the ledger, and null without one', async () => {
    const paid = await paidOrder();
    const seller = paid.sellerOrders[0]!;
    const terms = async () => {
      const queued = await value(market, () => repository.findUnrecordedLedger(market, 500));
      return queued.find((r) => r.sellerOrder.id === seller.id)?.commissionTax;
    };
    expect(await terms()).toBeNull();
    await owner.query(
      `UPDATE ordering.orders SET platform_registered = true, platform_registration_period_id = $2,
         commission_tax_rate_bps = 1000, commission_tax_method = 'included' WHERE id = $1`,
      [paid.id, ids.next()],
    );
    expect(await terms()).toEqual({ rateBps: 1000, method: 'included' });
  });

  it('queues paid seller orders for the ledger once and marks them recorded', async () => {
    const paid = await paidOrder();
    const seller = paid.sellerOrders[0]!;

    const queued = await value(market, () => repository.findUnrecordedLedger(market, 500));
    const entry = queued.find((r) => r.sellerOrder.id === seller.id);
    expect(entry?.lines.map((l) => l.commissionRateBps)).toEqual([1500]);

    // True for the first mark only: the event of the mark is published once.
    const mark = () => value(market, () => repository.markLedgerRecorded(market, seller.id));
    expect([await mark(), await mark()]).toEqual([true, false]);
    const after = await value(market, () => repository.findUnrecordedLedger(market, 500));
    const read = await value(market, () =>
      repository.findForSeller(market, seller.sellerId, seller.id),
    );
    expect(after.some((r) => r.sellerOrder.id === seller.id)).toBe(false);
    expect(read?.sellerOrder.ledgerState).toBe('recorded');
    const refused = (set: string) =>
      sql.query(`UPDATE ordering.seller_orders SET ${set} WHERE id = '${seller.id}'`).then(
        () => 'allowed',
        (error: { code?: string }) => error.code,
      );
    expect(await refused(`ledger_state = 'done'`)).toBe('23514');
  });

  it('refuses fulfilment fields that do not fit the state', async () => {
    const paid = await paidOrder();
    const id = paid.sellerOrders[0]!.id;
    const attempt = (set: string) =>
      sql.query(`UPDATE ordering.seller_orders SET ${set} WHERE id = '${id}'`).then(
        () => 'allowed',
        (error: { code?: string }) => error.code,
      );

    // Shipped needs a carrier and a time; delivery cannot precede shipment; a to-ship order has none.
    expect(await attempt(`fulfilment = 'shipped'`)).toBe(CHECK);
    expect(await attempt(`fulfilment = 'shipped', carrier = 'Post'`)).toBe(CHECK);
    expect(
      await attempt(
        `fulfilment = 'delivered', carrier = 'Post', shipped_at = now(), delivered_at = now() - interval '1 day'`,
      ),
    ).toBe(CHECK);
    expect(await attempt(`carrier = 'Post'`)).toBe(CHECK);
    expect(await attempt(`fulfilment = 'lost'`)).toBe(CHECK);
    expect(await attempt(`subtotal_amount = 1`)).toBe('42501');
  });

  describe('delivery method, ready time and attention', () => {
    const withMethod = (
      base: OrderState,
      deliveryMethod: 'pickup' | 'instant' | 'same_day' | 'scheduled',
      deliveryWindow: { start: Temporal.Instant; end: Temporal.Instant } | null,
    ): OrderState => ({
      ...base,
      sellerOrders: base.sellerOrders.map((s) => ({ ...s, deliveryMethod, deliveryWindow })),
    });

    it.each(['pickup', 'instant', 'same_day'] as const)(
      'round-trips the %s method with no window',
      async (method) => {
        const order = withMethod(newOrder(), method, null);
        await value(market, () => repository.insert(market, order));
        expect(await value(market, () => repository.findById(market, order.id))).toEqual(order);
      },
    );

    it('round-trips a scheduled method with its window as UTC instants', async () => {
      const window = { start: T0.add({ hours: 26 }), end: T0.add({ hours: 28 }) };
      const order = withMethod(newOrder(), 'scheduled', window);
      await value(market, () => repository.insert(market, order));
      const read = await value(market, () => repository.findById(market, order.id));
      expect(read?.sellerOrders[0]?.deliveryWindow).toEqual(window);
    });

    it('refuses a method without its window, a window on another method and an empty window', async () => {
      const insert = (order: OrderState) =>
        value(market, () => repository.insert(market, order)).then(
          () => 'allowed',
          (error: { code?: string; meta?: { code?: string } }) =>
            error.meta?.code ?? error.code ?? 'error',
        );
      const window = { start: T0.add({ hours: 2 }), end: T0.add({ hours: 3 }) };
      expect(await insert(withMethod(newOrder(), 'scheduled', null))).not.toBe('allowed');
      expect(await insert(withMethod(newOrder(), 'instant', window))).not.toBe('allowed');
      expect(
        await insert(withMethod(newOrder(), 'scheduled', { start: window.end, end: window.start })),
      ).not.toBe('allowed');
    });

    /** An order paid at T0 + 1 minute whose seller order waits for its seller's answer. */
    const awaitingAcceptance = async () => {
      const order = newOrder();
      await value(market, () => repository.insert(market, order));
      const seller = { ...order.sellerOrders[0]!, acceptBy: T0.add({ minutes: 31 }) };
      const paid = {
        ...order,
        status: 'confirmed' as const,
        paymentState: 'captured' as const,
        stripePaymentIntentId: `pi_test_${order.id}`,
        confirmedAt: T0.add({ minutes: 1 }),
        sellerOrders: [seller],
      };
      expect(await value(market, () => repository.save(market, paid))).toBe('saved');
      return { order, seller };
    };

    it('stores the deadline at payment and saves the acceptance once, only while paid, to-ship and not cancelled', async () => {
      const unpaid = newOrder();
      await value(market, () => repository.insert(market, unpaid));
      const early = { ...unpaid.sellerOrders[0]!, acceptedAt: T0 };
      expect(await value(market, () => repository.saveAccepted(market, early))).toBe('stale');

      const { order, seller } = await awaitingAcceptance();
      const stored = await value(market, () => repository.findById(market, order.id));
      expect(stored?.sellerOrders[0]).toMatchObject({
        acceptedAt: null,
        acceptBy: T0.add({ minutes: 31 }),
        acceptTargetAt: null,
        readyDeadlineAt: null,
        collectDeadlineAt: null,
      });
      const accepted = { ...seller, acceptedAt: T0.add({ minutes: 3 }) };
      expect(await value(market, () => repository.saveAccepted(market, accepted))).toBe('saved');
      expect(await value(market, () => repository.saveAccepted(market, accepted))).toBe('stale');
      expect(await value(other, () => repository.saveAccepted(other, accepted))).toBe('stale');
      const read = await value(market, () => repository.findById(market, order.id));
      expect(read?.sellerOrders[0]?.acceptedAt).toEqual(accepted.acceptedAt);

      // A cancelled seller order is never accepted.
      const second = await awaitingAcceptance();
      await sql.query(
        "UPDATE ordering.seller_orders SET cancelled_at = $2, cancel_kind = 'admin' WHERE id = $1",
        [second.seller.id, new Date(T0.epochMilliseconds)],
      );
      expect(
        await value(market, () =>
          repository.saveAccepted(market, { ...second.seller, acceptedAt: T0 }),
        ),
      ).toBe('stale');
    });

    it('lists and counts the seller orders waiting for an answer, until accepted or cancelled', async () => {
      const waiting = await awaitingAcceptance();
      const sellerId = waiting.seller.sellerId;
      const filter = {
        fulfilment: 'to-ship' as const,
        stage: 'awaiting-acceptance' as const,
        from: null,
        to: null,
      };
      const ids = async () =>
        (
          await value(market, () =>
            repository.listForSeller(market, sellerId, filter, { limit: 50, after: null }),
          )
        ).map((r) => r.sellerOrder.id);
      const counts = () => value(market, () => repository.countForSeller(market, sellerId));
      const before = await counts();

      expect(await ids()).toContain(waiting.seller.id);
      expect(before.awaitingAcceptance).toBeGreaterThanOrEqual(1);
      expect(
        await value(market, () => repository.countMatchingForSeller(market, sellerId, filter)),
      ).toBe(before.awaitingAcceptance);

      await value(market, () =>
        repository.saveAccepted(market, { ...waiting.seller, acceptedAt: T0.add({ minutes: 2 }) }),
      );
      expect(await ids()).not.toContain(waiting.seller.id);
      const after = await counts();
      expect(after.awaitingAcceptance).toBe(before.awaitingAcceptance - 1);
      // Accepted orders stay under To ship.
      expect(after.toShip).toBe(before.toShip);

      const second = await awaitingAcceptance();
      await sql.query(
        "UPDATE ordering.seller_orders SET cancelled_at = $2, cancel_kind = 'admin' WHERE id = $1",
        [second.seller.id, new Date(T0.epochMilliseconds)],
      );
      const cancelledRows = await value(market, () =>
        repository.listForSeller(market, second.seller.sellerId, filter, {
          limit: 50,
          after: null,
        }),
      );
      expect(cancelledRows.map((r) => r.sellerOrder.id)).not.toContain(second.seller.id);
    });

    it('lists and counts each open stage and the closed orders apart', async () => {
      const stageIds = async (
        sellerId: Id<'Seller'>,
        stage: 'awaiting-acceptance' | 'preparing' | 'ready' | 'closed',
      ) => {
        const filter = {
          fulfilment: stage === 'closed' ? null : ('to-ship' as const),
          stage,
          from: null,
          to: null,
        };
        const rows = await value(market, () =>
          repository.listForSeller(market, sellerId, filter, { limit: 50, after: null }),
        );
        const matching = await value(market, () =>
          repository.countMatchingForSeller(market, sellerId, filter),
        );
        expect(matching).toBe(rows.length);
        return rows.map((r) => r.sellerOrder.id);
      };
      const waiting = await awaitingAcceptance();
      const preparing = await awaitingAcceptance();
      const accepted = { ...preparing.seller, acceptedAt: T0.add({ minutes: 2 }) };
      await value(market, () => repository.saveAccepted(market, accepted));
      const ready = await awaitingAcceptance();
      const readyAccepted = { ...ready.seller, acceptedAt: T0.add({ minutes: 2 }) };
      await value(market, () => repository.saveAccepted(market, readyAccepted));
      await value(market, () =>
        repository.saveReady(market, { ...readyAccepted, readyAt: T0.add({ minutes: 4 }) }),
      );
      const closed = await awaitingAcceptance();
      await sql.query(
        "UPDATE ordering.seller_orders SET cancelled_at = $2, cancel_kind = 'seller-rejected', reject_reason = 'unavailable' WHERE id = $1",
        [closed.seller.id, new Date(T0.epochMilliseconds)],
      );

      // Each test order has its own seller: every order shows under exactly one stage of its seller.
      const stages = ['awaiting-acceptance', 'preparing', 'ready', 'closed'] as const;
      const expected = [
        [waiting, 'awaiting-acceptance'],
        [preparing, 'preparing'],
        [ready, 'ready'],
        [closed, 'closed'],
      ] as const;
      for (const [one, stage] of expected) {
        const own = one.seller.sellerId;
        for (const each of stages) {
          expect(await stageIds(own, each)).toEqual(each === stage ? [one.seller.id] : []);
        }
        const counts = await value(market, () => repository.countForSeller(market, own));
        expect(counts).toMatchObject({
          toShip: stage === 'closed' ? 0 : 1,
          awaitingAcceptance: stage === 'awaiting-acceptance' ? 1 : 0,
          preparing: stage === 'preparing' ? 1 : 0,
          ready: stage === 'ready' ? 1 : 0,
          cancelled: stage === 'closed' ? 1 : 0,
        });
      }
    });

    it('saves ready once, only once accepted and while to-ship, and then answers stale', async () => {
      const { order, seller } = await awaitingAcceptance();
      const ready = { ...seller, readyAt: T0.add({ minutes: 5 }) };
      // Not accepted yet: never ready.
      expect(await value(market, () => repository.saveReady(market, ready))).toBe('stale');
      await value(market, () =>
        repository.saveAccepted(market, { ...seller, acceptedAt: T0.add({ minutes: 2 }) }),
      );

      expect(await value(market, () => repository.saveReady(market, ready))).toBe('saved');
      expect(await value(market, () => repository.saveReady(market, ready))).toBe('stale');
      const read = await value(market, () => repository.findById(market, order.id));
      expect(read?.sellerOrders[0]?.readyAt).toEqual(ready.readyAt);
      // Another Market's id of the same value finds nothing.
      expect(await value(other, () => repository.saveReady(other, ready))).toBe('stale');
    });

    describe("the deadlines by the store's own hours (ADR-0064)", () => {
      const GRACE = 24;
      const NOW = T0.add({ hours: 200 });
      /** An accepted order; `ready` also marks it ready. The deadlines are as given. */
      const accepted = async (
        over: Partial<SellerOrder> = {},
        ready: Partial<SellerOrder> | null = null,
      ) => {
        const base = newOrder();
        const order = {
          ...base,
          sellerOrders: base.sellerOrders.map((s) => ({
            ...s,
            deliveryMethod: over.deliveryMethod ?? s.deliveryMethod,
          })),
        };
        await value(market, () => repository.insert(market, order));
        const seller: SellerOrder = {
          ...order.sellerOrders[0]!,
          acceptedAt: T0.add({ minutes: 1 }),
          ...over,
        };
        const paid = {
          ...order,
          status: 'confirmed' as const,
          paymentState: 'captured' as const,
          stripePaymentIntentId: `pi_test_${order.id}`,
          confirmedAt: T0.add({ minutes: 1 }),
          sellerOrders: [seller],
        };
        expect(await value(market, () => repository.save(market, paid))).toBe('saved');
        if (ready !== null) {
          const marked = { ...seller, readyAt: T0.add({ minutes: 2 }), ...ready };
          expect(await value(market, () => repository.saveReady(market, marked))).toBe('saved');
        }
        return order.sellerOrders[0]!.id;
      };
      const idsOf = (found: readonly { readonly sellerOrderId: string }[]) =>
        found.map((entry) => entry.sellerOrderId);
      const overdue = async (now: Temporal.Instant, target = market) =>
        idsOf(await value(target, () => repository.findReadyOverdue(target, now, GRACE, 500)));
      const uncollected = async (now: Temporal.Instant, target = market) =>
        idsOf(await value(target, () => repository.findPickupUncollected(target, now, GRACE, 500)));

      it('stores each deadline with its own step', async () => {
        const { order, seller } = await awaitingAcceptance();
        const taken = {
          ...seller,
          acceptedAt: T0.add({ minutes: 3 }),
          readyDeadlineAt: T0.add({ hours: 60 }),
        };
        expect(await value(market, () => repository.saveAccepted(market, taken))).toBe('saved');
        const read = await value(market, () => repository.findById(market, order.id));
        expect(read?.sellerOrders[0]).toMatchObject({
          readyDeadlineAt: taken.readyDeadlineAt,
          collectDeadlineAt: null,
        });

        // At payment (Automatic), and the ready mark of a pickup.
        const readyDeadlineAt = T0.add({ hours: 70 });
        const collectDeadlineAt = T0.add({ hours: 80 });
        const id = await accepted(
          { deliveryMethod: 'pickup', readyDeadlineAt },
          { collectDeadlineAt },
        );
        const { rows } = await sql.query<{ ready_deadline_at: Date; collect_deadline_at: Date }>(
          'SELECT ready_deadline_at, collect_deadline_at FROM ordering.seller_orders WHERE id = $1',
          [id],
        );
        expect(rows).toEqual([
          {
            ready_deadline_at: new Date(readyDeadlineAt.epochMilliseconds),
            collect_deadline_at: new Date(collectDeadlineAt.epochMilliseconds),
          },
        ]);
      });

      it('finds an unready order by its stored deadline, else by the grace', async () => {
        const waits = await accepted({ readyDeadlineAt: NOW.add({ seconds: 1 }) });
        const due = await accepted({ readyDeadlineAt: NOW });
        const plain = await accepted();
        const made = await accepted({ readyDeadlineAt: NOW }, {});

        const found = await overdue(NOW);
        expect(found).toEqual(expect.arrayContaining([due, plain]));
        expect(found).not.toContain(waits);
        expect(found).not.toContain(made);
        expect(await overdue(NOW.add({ seconds: 1 }))).toContain(waits);
        // A stored deadline earlier than the grace counts too; the plain order still has time.
        const early = await accepted({ readyDeadlineAt: T0.add({ hours: 2 }) });
        const soon = await overdue(T0.add({ hours: 3 }));
        expect(soon).toContain(early);
        expect(soon).not.toContain(plain);
        expect(await overdue(NOW, other)).not.toContain(due);
      });

      it('finds an uncollected pickup by its stored deadline, else by the grace', async () => {
        const pickup = { deliveryMethod: 'pickup' as const };
        const waits = await accepted(pickup, { collectDeadlineAt: NOW.add({ seconds: 1 }) });
        const due = await accepted(pickup, { collectDeadlineAt: NOW });
        const plain = await accepted(pickup, {});

        const found = await uncollected(NOW);
        expect(found).toEqual(expect.arrayContaining([due, plain]));
        expect(found).not.toContain(waits);
        expect(await uncollected(NOW.add({ seconds: 1 }))).toContain(waits);
        const soon = await uncollected(T0.add({ hours: 3 }));
        expect(soon).not.toContain(due);
        expect(soon).not.toContain(plain);
        expect(await uncollected(NOW, other)).not.toContain(due);
      });

      it('refuses a deadline without its step or before it, and one to collect a delivery', async () => {
        const set = (id: string, column: string, at: Temporal.Instant) =>
          sql
            .query(`UPDATE ordering.seller_orders SET ${column} = $2 WHERE id = $1`, [
              id,
              new Date(at.epochMilliseconds),
            ])
            .then(
              () => 'allowed',
              (error: { constraint?: string }) => error.constraint,
            );
        const waiting = (await awaitingAcceptance()).seller.id;
        const pickup = await accepted({ deliveryMethod: 'pickup' }, {});
        const unready = await accepted({ deliveryMethod: 'pickup' });
        const courier = await accepted({}, {});

        expect(await set(waiting, 'ready_deadline_at', NOW)).toBe(
          'seller_orders_ready_deadline_check',
        );
        expect(await set(pickup, 'ready_deadline_at', T0)).toBe(
          'seller_orders_ready_deadline_check',
        );
        for (const [id, at] of [
          [unready, NOW],
          [courier, NOW],
          [pickup, T0],
        ] as const) {
          expect(await set(id, 'collect_deadline_at', at)).toBe(
            'seller_orders_collect_deadline_check',
          );
        }
        expect(await set(pickup, 'collect_deadline_at', NOW)).toBe('allowed');
      });
    });

    it('saves the platform-attention state once', async () => {
      const order = newOrder();
      await value(market, () => repository.insert(market, order));
      const flagged = { ...order.sellerOrders[0]!, deliveryAttention: 'no-carrier' as const };

      expect(await value(market, () => repository.saveAttention(market, flagged))).toBe('saved');
      expect(await value(market, () => repository.saveAttention(market, flagged))).toBe('stale');
      const read = await value(market, () => repository.findById(market, order.id));
      expect(read?.sellerOrders[0]?.deliveryAttention).toBe('no-carrier');
    });

    it('replaces a note only while it stands; on a cancelled part only by "nobody knows"', async () => {
      const order = newOrder();
      await value(market, () => repository.insert(market, order));
      const part = order.sellerOrders[0]!;
      await value(market, () =>
        repository.saveAttention(market, { ...part, deliveryAttention: 'no-carrier' }),
      );
      const replace = (from: 'no-carrier' | 'carrier-unknown', to: typeof from, where = market) =>
        value(where, () => repository.replaceAttention(where, part.id, from, to));
      expect(await replace('carrier-unknown', 'no-carrier')).toBe('stale');
      expect(await replace('no-carrier', 'carrier-unknown', other)).toBe('stale');
      expect(await replace('no-carrier', 'carrier-unknown')).toBe('saved');
      expect(await replace('carrier-unknown', 'no-carrier')).toBe('saved');

      await sql.query(
        "UPDATE ordering.seller_orders SET cancelled_at = $2, cancel_kind = 'admin' WHERE id = $1",
        [part.id, new Date(T0.epochMilliseconds)],
      );
      // A courier may hold the delivery of a part that was cancelled meanwhile.
      expect(await replace('no-carrier', 'carrier-unknown')).toBe('saved');
      expect(await replace('carrier-unknown', 'no-carrier')).toBe('stale');
    });

    it('saves a carrier problem on a shipped seller order, replaces an earlier one and keeps other reasons', async () => {
      const order = newOrder();
      await value(market, () => repository.insert(market, order));
      const base = order.sellerOrders[0]!;
      const shipped = {
        ...base,
        fulfilment: 'shipped' as const,
        shippedAt: T0,
        carrier: 'Drive',
        trackingRef: 'TRK1',
      };
      await value(market, () => repository.saveFulfilment(market, shipped, 'to-ship'));

      const failed = { ...shipped, deliveryAttention: 'carrier-exception' as const };
      expect(await value(market, () => repository.saveCarrierProblem(market, failed))).toBe(
        'saved',
      );
      const cancelled = { ...shipped, deliveryAttention: 'carrier-cancelled' as const };
      expect(await value(market, () => repository.saveCarrierProblem(market, cancelled))).toBe(
        'saved',
      );
      let read = await value(market, () => repository.findById(market, order.id));
      expect(read?.sellerOrders[0]?.deliveryAttention).toBe('carrier-cancelled');

      // A delivery clears it (the domain function does; the fulfilment write stores the result).
      const delivered = {
        ...shipped,
        fulfilment: 'delivered' as const,
        deliveredAt: T0,
        deliveryAttention: null,
      };
      expect(
        await value(market, () => repository.saveFulfilment(market, delivered, 'shipped')),
      ).toBe('saved');
      read = await value(market, () => repository.findById(market, order.id));
      expect(read?.sellerOrders[0]?.deliveryAttention).toBeNull();
      // A delivered seller order is never flagged afterwards.
      expect(await value(market, () => repository.saveCarrierProblem(market, failed))).toBe(
        'stale',
      );
    });

    it('records the over-cap fallback once and never touches the attention', async () => {
      const order = newOrder();
      await value(market, () => repository.insert(market, order));
      const id = order.sellerOrders[0]!.id;
      expect(await value(market, () => repository.saveFallbackOverCap(market, id, T0))).toBe(
        'saved',
      );
      expect(
        await value(market, () =>
          repository.saveFallbackOverCap(market, id, T0.add({ minutes: 1 })),
        ),
      ).toBe('stale');
      expect(await value(other, () => repository.saveFallbackOverCap(other, id, T0))).toBe('stale');
      const read = await value(market, () => repository.findById(market, order.id));
      expect(read?.sellerOrders[0]?.deliveryAttention).toBeNull();
    });

    it('does not overwrite an admin follow-up reason with a carrier problem', async () => {
      const order = newOrder();
      await value(market, () => repository.insert(market, order));
      const base = order.sellerOrders[0]!;
      await value(market, () =>
        repository.saveAttention(market, { ...base, deliveryAttention: 'carrier-unknown' }),
      );
      expect(
        await value(market, () =>
          repository.saveCarrierProblem(market, {
            ...base,
            deliveryAttention: 'carrier-exception',
          }),
        ),
      ).toBe('stale');
    });
  });

  describe('seller health feed', () => {
    const sellerId = ids.next<'Seller'>();
    /**
     * An order of `sellerId`, paid at `paidAt`, accepted at `acceptedAt` (the payment time unless
     * given) and (when given) marked ready at `readyAt`.
     */
    const paidOrder = async (
      owner: MarketContext,
      seller: Id<'Seller'>,
      paidAt: Temporal.Instant | null,
      readyAt: Temporal.Instant | null,
      acceptedAt: Temporal.Instant | null = paidAt,
    ) => {
      const base = newOrder(ids.next<'Account'>(), T0.add({ hours: -30 }));
      const order: OrderState = {
        ...base,
        marketId: owner.marketId,
        sellerOrders: [{ ...base.sellerOrders[0]!, sellerId: seller, readyPrepMinutes: 45 }],
      };
      await value(owner, () => repository.insert(owner, order));
      if (paidAt === null) return order;
      const accepted = { ...order.sellerOrders[0]!, acceptedAt };
      await value(owner, () =>
        repository.save(owner, {
          ...order,
          status: 'confirmed',
          paymentState: 'captured',
          stripePaymentIntentId: `pi_test_${order.id}`,
          confirmedAt: paidAt,
          sellerOrders: [accepted],
        }),
      );
      if (readyAt !== null) {
        await value(owner, () => repository.saveReady(owner, { ...accepted, readyAt }));
      }
      return order;
    };

    it('answers the paid and ready seller orders of one seller in a span, and nothing else', async () => {
      const from = T0.add({ hours: -24 });
      const to = T0;
      await paidOrder(market, sellerId, T0.add({ hours: -20 }), T0.add({ hours: -19 }));
      await paidOrder(market, sellerId, T0.add({ hours: -10 }), null);
      // Accepted an hour after its payment (seller accept flow): its promise starts then.
      await paidOrder(
        market,
        sellerId,
        T0.add({ hours: -12 }),
        T0.add({ hours: -10, minutes: -30 }),
        T0.add({ hours: -11 }),
      );
      // Outside the span, unpaid, another seller, another Market: none of these count.
      await paidOrder(market, sellerId, T0.add({ hours: -40 }), T0.add({ hours: -39 }));
      await paidOrder(market, sellerId, null, null);
      await paidOrder(market, ids.next<'Seller'>(), T0.add({ hours: -5 }), T0.add({ hours: -4 }));
      await paidOrder(other, sellerId, T0.add({ hours: -5 }), T0.add({ hours: -4 }));

      const rows = await value(market, () =>
        repository.sellerHealthRows(market, sellerId, from, to, 100),
      );

      expect(rows.paidAt.map(String).sort()).toEqual(
        [T0.add({ hours: -20 }), T0.add({ hours: -12 }), T0.add({ hours: -10 })].map(String).sort(),
      );
      const byReady = (a: { readyAt: Temporal.Instant }, b: { readyAt: Temporal.Instant }) =>
        Temporal.Instant.compare(a.readyAt, b.readyAt);
      expect([...rows.ready].sort(byReady)).toEqual([
        {
          readyAt: T0.add({ hours: -19 }),
          acceptedAt: T0.add({ hours: -20 }),
          deliveryMethod: 'instant',
          deliveryWindow: null,
          readyPrepMinutes: 45,
        },
        {
          readyAt: T0.add({ hours: -10, minutes: -30 }),
          acceptedAt: T0.add({ hours: -11 }),
          deliveryMethod: 'instant',
          deliveryWindow: null,
          readyPrepMinutes: 45,
        },
      ]);
    });

    it('answers the seller orders answered in a span against their acceptance target', async () => {
      const seller = ids.next<'Seller'>();
      /** Paid at `paidAt` awaiting its seller: deadline 30 minutes, target 10, as payment fixes them. */
      const awaiting = async (owner: MarketContext, paidAt: Temporal.Instant) => {
        const base = newOrder(ids.next<'Account'>(), T0.add({ hours: -30 }));
        const order: OrderState = {
          ...base,
          marketId: owner.marketId,
          sellerOrders: [{ ...base.sellerOrders[0]!, sellerId: seller, readyPrepMinutes: 45 }],
        };
        await value(owner, () => repository.insert(owner, order));
        const waiting = {
          ...order.sellerOrders[0]!,
          acceptedAt: null,
          acceptBy: paidAt.add({ minutes: 30 }),
          acceptTargetAt: paidAt.add({ minutes: 10 }),
        };
        await value(owner, () =>
          repository.save(owner, {
            ...order,
            status: 'confirmed',
            paymentState: 'captured',
            stripePaymentIntentId: `pi_test_${order.id}`,
            confirmedAt: paidAt,
            sellerOrders: [waiting],
          }),
        );
        return waiting;
      };
      const accept = (owner: MarketContext, so: SellerOrder, at: Temporal.Instant) =>
        value(owner, () => repository.saveAccepted(owner, { ...so, acceptedAt: at }));

      const onTime = await awaiting(market, T0.add({ hours: -5 }));
      await accept(market, onTime, T0.add({ minutes: -5 * 60 + 10 }));
      const late = await awaiting(market, T0.add({ hours: -4 }));
      await accept(market, late, T0.add({ minutes: -4 * 60 + 25 }));
      const expired = await awaiting(market, T0.add({ hours: -3 }));
      await value(market, () =>
        repository.markSellerOrderCancelled(market, expired.id, {
          kind: 'expired',
          at: T0.add({ minutes: -3 * 60 + 30 }),
        }),
      );
      // Still waiting, accepted before the span, accepted at payment (no target), or in another
      // Market: none of these count.
      await awaiting(market, T0.add({ minutes: -5 }));
      const early = await awaiting(market, T0.add({ hours: -30 }));
      await accept(market, early, T0.add({ minutes: -30 * 60 + 5 }));
      await paidOrder(market, seller, T0.add({ hours: -2 }), null);
      const elsewhere = await awaiting(other, T0.add({ hours: -2 }));
      await accept(other, elsewhere, T0.add({ minutes: -2 * 60 + 1 }));

      const rows = await value(market, () =>
        repository.sellerHealthRows(market, seller, T0.add({ hours: -24 }), T0, 100),
      );
      const byAnswer = (a: { answeredAt: Temporal.Instant }, b: { answeredAt: Temporal.Instant }) =>
        Temporal.Instant.compare(a.answeredAt, b.answeredAt);
      expect([...rows.accept].sort(byAnswer)).toEqual([
        {
          answeredAt: T0.add({ minutes: -5 * 60 + 10 }),
          acceptedAt: T0.add({ minutes: -5 * 60 + 10 }),
          acceptTargetAt: T0.add({ minutes: -5 * 60 + 10 }),
        },
        {
          answeredAt: T0.add({ minutes: -4 * 60 + 25 }),
          acceptedAt: T0.add({ minutes: -4 * 60 + 25 }),
          acceptTargetAt: T0.add({ minutes: -4 * 60 + 10 }),
        },
        {
          answeredAt: T0.add({ minutes: -3 * 60 + 30 }),
          acceptedAt: null,
          acceptTargetAt: T0.add({ minutes: -3 * 60 + 10 }),
        },
      ]);
    });

    it('fails the read, rather than cut the count, when the seller has more rows than the limit', async () => {
      const busy = ids.next<'Seller'>();
      await paidOrder(market, busy, T0.add({ hours: -3 }), T0.add({ hours: -2 }));
      await paidOrder(market, busy, T0.add({ hours: -4 }), T0.add({ hours: -3 }));

      await expect(
        value(market, () =>
          repository.sellerHealthRows(market, busy, T0.add({ hours: -24 }), T0, 1),
        ),
      ).rejects.toThrow(RangeError);
    });
  });

  describe('customer totals (customers read model)', () => {
    const confirmedOrder = async (accountId: Id<'Account'>, at: Temporal.Instant) => {
      const order = newOrder(accountId, at);
      await value(market, () => repository.insert(market, order));
      await value(market, () =>
        repository.save(market, {
          ...order,
          status: 'confirmed',
          paymentState: 'captured',
          stripePaymentIntentId: `pi_test_${order.id}`,
          confirmedAt: at.add({ minutes: 5 }),
        }),
      );
      return order;
    };

    it('adds up confirmed orders only, with their first and last instants', async () => {
      const account = ids.next<'Account'>();
      await confirmedOrder(account, T0.add({ hours: 1 }));
      await confirmedOrder(account, T0.add({ hours: 3 }));
      await value(market, () => repository.insert(market, newOrder(account, T0.add({ hours: 5 }))));

      const totals = await value(market, () => repository.totalsOf(market, account));
      expect(totals).toMatchObject({
        orderCount: 2,
        spentMinor: 5000n,
        currency,
        refundCount: 0,
        refundedMinor: 0n,
      });
      expect(totals.firstConfirmedAt?.epochMilliseconds).toBe(
        T0.add({ hours: 1, minutes: 5 }).epochMilliseconds,
      );
      expect(totals.lastConfirmedAt?.epochMilliseconds).toBe(
        T0.add({ hours: 3, minutes: 5 }).epochMilliseconds,
      );
    });

    it('answers zero for an account with no confirmed order, and never across Markets', async () => {
      const account = ids.next<'Account'>();
      expect(await value(market, () => repository.totalsOf(market, account))).toEqual({
        orderCount: 0,
        firstConfirmedAt: null,
        lastConfirmedAt: null,
        spentMinor: null,
        currency: null,
        refundCount: 0,
        refundedMinor: 0n,
      });
      await confirmedOrder(account, T0.add({ hours: 7 }));
      expect((await value(other, () => repository.totalsOf(other, account))).orderCount).toBe(0);
    });

    it('walks the accounts with a confirmed order by id, once each', async () => {
      const first = ids.next<'Account'>();
      const second = ids.next<'Account'>();
      await confirmedOrder(first, T0.add({ hours: 9 }));
      await confirmedOrder(first, T0.add({ hours: 10 }));
      await confirmedOrder(second, T0.add({ hours: 11 }));
      const all = await value(market, () =>
        repository.accountsWithConfirmedOrders(market, null, 1000),
      );
      expect(all.filter((a) => a === first || a === second)).toEqual([first, second].sort());
      expect(new Set(all).size).toBe(all.length);
      const [lower, higher] = [first, second].sort();
      const after = await value(market, () =>
        repository.accountsWithConfirmedOrders(market, lower!, 1000),
      );
      expect(after).toContain(higher);
      expect(after).not.toContain(lower);
    });
  });

  it('reads the card payments of a day, and by name, for the nightly money check', async () => {
    const reader = new PrismaMoneyCheckReader(db.service);
    const from = Temporal.Instant.from('2031-05-01T00:00:00Z');
    const to = from.add({ hours: 24 });
    const order = async (at: Temporal.Instant, over: Partial<OrderState>) => {
      const base = newOrder(undefined, at);
      const row = { ...base, stripePaymentIntentId: `pi_${base.id}`, ...over };
      await value(market, () => repository.insert(market, row));
      return row;
    };
    const confirmed = { status: 'confirmed', paymentState: 'captured' } as const;
    // Placed the day before and confirmed on the day.
    const paid = await order(from.subtract({ minutes: 5 }), { ...confirmed, confirmedAt: from });
    const nextDay = await order(from, { ...confirmed, confirmedAt: to });
    const taken = await order(from, { paymentState: 'captured' });
    await order(from, {});

    const ofDay = (group: 'confirmed' | 'unconfirmed', target = market) =>
      value(target, () =>
        reader.cardPaymentsOfDay(target, { group, window: { from, to }, after: null }),
      );
    expect(await ofDay('confirmed')).toEqual({
      items: [
        {
          orderId: paid.id,
          paymentIntentId: `pi_${paid.id}`,
          paymentState: 'captured',
          cardMinor: 2500n,
          currency,
        },
      ],
      next: null,
    });
    expect((await ofDay('unconfirmed')).items.map(({ orderId }) => orderId)).toEqual([taken.id]);
    const named = (target: MarketContext) =>
      value(target, () =>
        reader.cardPayments(target, { ids: [paid.id], providerRefs: [`pi_${nextDay.id}`] }),
      );
    expect((await named(market)).map(({ orderId }) => orderId).sort()).toEqual(
      [paid.id, nextDay.id].sort(),
    );
    expect(await named(other)).toEqual([]);
  });
});
