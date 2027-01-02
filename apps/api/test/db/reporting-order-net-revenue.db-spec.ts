import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { DeliveryCostRecorder } from '../../src/modules/reporting/application/delivery-cost-recorder';
import { LedgerRecorder } from '../../src/modules/reporting/application/ledger-recorder';
import {
  OrderNetRevenueRecorder,
  PlatformCreditRecorder,
} from '../../src/modules/reporting/application/order-net-revenue-recorder';
import { ReportingFactConflict } from '../../src/modules/reporting/application/ports/fact-store';
import type { LedgerSourceEntry } from '../../src/modules/reporting/application/ports/ledger-sources';
import type { OrderNetRevenueRead } from '../../src/modules/reporting/application/ports/order-net-revenue-sources';
import type { DeliveryCostSource } from '../../src/modules/reporting/domain/delivery-cost';
import type { PlatformCredit } from '../../src/modules/reporting/domain/order-net-revenue';
import { PrismaDeliveryCostStore } from '../../src/modules/reporting/infrastructure/prisma-delivery-cost-store';
import { PrismaLedgerFactStore } from '../../src/modules/reporting/infrastructure/prisma-ledger-fact-store';
import {
  PrismaOrderNetRevenueStore,
  PrismaPlatformCreditStore,
} from '../../src/modules/reporting/infrastructure/prisma-order-net-revenue-store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  gate,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { feeChargeOf } from '../support/fee-charge';

// Net revenue per order and the credits given outside an order on PostgreSQL (net revenue, PR 2.1),
// for both Market fixtures, as the application role: the three writers (what the owners reported, a
// delivery cost, a ledger row) in any order come to one figure, an older read never replaces a newer
// one, two writers at once lose nothing, and the database refuses figures that do not add up. The
// delivery and the ledger writer at once are in reporting-ledger.db-spec.ts, whose own database the
// SERIALIZABLE ledger units need. The rule itself is in domain/order-net-revenue.spec.ts.

const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const NOW = Temporal.Instant.from('2032-05-10T02:00:00Z');
const LATER = NOW.add({ minutes: 1 });
/** 1 May 2032 in both zones, still 30 April in UTC. */
const PAID = Temporal.Instant.from('2032-04-30T15:30:00Z');

describe.each(TEST_MARKETS)('reporting net revenue in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCIES[code] as string;
  /** Goods 80.00, 5.00 of it paid by the platform; AU has the tax inside the price, ZZ on top. */
  const goods = code === 'AU' ? { amount: 7500n, tax: 682n } : { amount: 8100n, tax: 600n };
  const commission = code === 'AU' ? 1091n : 1200n;
  /** Commission, 1.00 left of the delivery, less the discount and the card fee. */
  const net = commission + 100n - 500n - 174n;
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  const zone = {
    zoneOf: (target: MarketContext) => ZONES[target.marketId] as string,
    currencyOf: (target: MarketContext) => CURRENCIES[target.marketId] as string,
  };
  let db: Persistence;
  let orders: OrderNetRevenueRecorder;
  let deliveries: DeliveryCostRecorder;
  let ledger: LedgerRecorder;
  let credits: PlatformCreditRecorder;

  beforeAll(() => {
    db = createPersistence();
    const now = () => NOW;
    orders = new OrderNetRevenueRecorder({
      store: new PrismaOrderNetRevenueStore(db.service, now),
      zone,
    });
    deliveries = new DeliveryCostRecorder({
      store: new PrismaDeliveryCostStore(db.service, now),
      zone,
      orders,
    });
    ledger = new LedgerRecorder({
      store: new PrismaLedgerFactStore(db.service, now),
      zone,
      orders,
    });
    credits = new PlatformCreditRecorder({
      store: new PrismaPlatformCreditStore(db.service, now),
      zone,
    });
  });
  afterAll(() => db.close());

  const within = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const done = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!done.ok) throw new Error('unit failed');
    return done.value;
  };

  const placed = () => {
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    const sellerId = ids.next<'Seller'>();
    const orderLineId = ids.next<'OrderLine'>();
    const read = (
      readAt = NOW,
      over: Partial<OrderNetRevenueRead['goods']['value']> = {},
    ): OrderNetRevenueRead => ({
      goods: {
        value: {
          orderId,
          currency,
          paidAt: PAID,
          sellerOrders: [
            {
              sellerOrderId,
              ledgerState: 'recorded',
              courier: true,
              lines: [{ orderLineId, goods, taxInclusive: code === 'AU', platformDiscount: 500n }],
            },
          ],
          refunds: [],
          refundSales: [],
          ledgerCommission: commission,
          ...over,
        },
        readAt,
      },
      cashback: { value: [], readAt },
      fees: { value: { state: 'read', charges: [feeChargeOf(174n, currency)] }, readAt },
      disputes: { value: { disputes: [], ledger: [] }, readAt },
    });
    const delivery = (over: Partial<DeliveryCostSource> = {}): DeliveryCostSource => ({
      sellerOrderId,
      orderId,
      sellerId,
      currency,
      paidAt: PAID,
      deliveryMethod: 'instant',
      deliveryState: null,
      stage: 'shipped',
      closed: false,
      courierBooked: true,
      attention: null,
      quote: { fleet: 'uber_direct', amount: 1100n, margin: 100n },
      price: 1200n,
      discount: 0n,
      freeDeliveryReason: null,
      refunded: 0n,
      booking: { fleet: 'uber_direct', progress: 'booked' },
      fallback: null,
      fees: null,
      invoiced: null,
      charged: null,
      creditedByMistake: null,
      ...over,
    });
    const entry = (kind: LedgerSourceEntry['kind'], amount: bigint): LedgerSourceEntry => ({
      entryId: ids.next<'LedgerEntry'>(),
      sellerOrderId,
      sellerId,
      kind,
      amount,
      baseAmount: amount,
      currency,
      occurredAt: PAID,
    });
    /** Reporting's own sales fact: the ledger writer finds the order through it. */
    const sold = () =>
      within(async () => {
        const recordedAt = new Date(NOW.epochMilliseconds);
        const paidAt = new Date(PAID.epochMilliseconds);
        await db.service.tx(market).reportingSellerOrder.create({
          data: {
            marketId: market.marketId,
            tenantId: market.tenantId,
            sellerOrderId,
            orderId,
            sellerId,
            currency,
            goodsAmount: goods.amount,
            goodsTaxAmount: goods.tax,
            units: 1,
            shippingAmount: 1200n,
            shippingTaxAmount: 0n,
            paidAt,
            paidDay: new Date('2032-05-01T00:00:00Z'),
            recordedAt,
            updatedAt: recordedAt,
          },
        });
      });
    return { orderId, sellerOrderId, orderLineId, read, delivery, entry, sold };
  };
  type Placed = ReturnType<typeof placed>;

  const record = (...reads: OrderNetRevenueRead[]) => within(() => orders.record(market, reads));
  const deliver = (o: Placed, over: Partial<DeliveryCostSource> = {}, readAt = NOW) =>
    within(() => deliveries.record(market, [{ source: o.delivery(over), readAt }]));
  const post = (...entries: LedgerSourceEntry[]) => within(() => ledger.record(market, entries));
  const rowOf = (orderId: string, target = market) =>
    within(
      () =>
        db.service.tx(target).reportingOrderNetRevenue.findFirst({
          where: { marketId: target.marketId, orderId },
        }),
      target,
    );

  it('comes to the same row in whatever order the three writers run', async () => {
    const writers = (o: Placed) => [
      () => record(o.read()),
      () => deliver(o),
      () => post(o.entry('commission', commission)),
    ];
    for (const order of [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]) {
      const o = placed();
      await o.sold();
      const steps = writers(o);
      for (const [done, index] of order.entries()) {
        if (done > 0) {
          expect(await rowOf(o.orderId)).toMatchObject({ status: 'waiting', netAmount: null });
        }
        await steps[index]?.();
      }
      const at = new Date(NOW.epochMilliseconds);
      expect(await rowOf(o.orderId)).toEqual({
        marketId: market.marketId,
        tenantId: market.tenantId,
        orderId: o.orderId,
        currency,
        paidAt: new Date(PAID.epochMilliseconds),
        paidDay: new Date('2032-05-01T00:00:00Z'),
        status: 'counted',
        netAmount: net,
        goodsState: 'known',
        goodsReadAt: at,
        gmvAmount: goods.amount - goods.tax,
        sellerOrderIds: [o.sellerOrderId],
        courierSellerOrders: 1,
        ledgerCommissionAmount: commission,
        platformDiscountAmount: 500n,
        platformRefundAmount: 0n,
        commissionState: 'known',
        commissionAmount: commission,
        deliveryState: 'known',
        deliveryResultAmount: 100n,
        cashbackState: 'known',
        cashbackAmount: 0n,
        cashbackReadAt: at,
        feeState: 'known',
        feeAmount: 174n,
        feeReadAt: at,
        feesComplete: true,
        disputeState: 'known',
        lostDisputeAmount: 0n,
        disputeReadAt: at,
        recordedAt: at,
        updatedAt: at,
      });
    }
  });

  const counted = async () => {
    const o = placed();
    await o.sold();
    await record(o.read());
    await deliver(o);
    await post(o.entry('commission', commission));
    expect(await rowOf(o.orderId)).toMatchObject({ status: 'counted', netAmount: net });
    return o;
  };

  it('never counts the tax on the commission as income, nor waits for it (ADR-0073)', async () => {
    const o = await counted();
    const before = await rowOf(o.orderId);
    await post(o.entry('commission-tax', 150n), o.entry('refund-commission-tax', 30n));
    expect(await rowOf(o.orderId)).toEqual(before);
    await record(o.read());
    expect(await rowOf(o.orderId)).toMatchObject({
      status: 'counted',
      netAmount: net,
      commissionAmount: commission,
      ledgerCommissionAmount: commission,
    });
  });

  it('waits from the refund of the commission until the order is read again', async () => {
    const o = await counted();
    await post(o.entry('refund-commission', commission));
    expect(await rowOf(o.orderId)).toMatchObject({
      status: 'waiting',
      netAmount: null,
      commissionState: 'waiting',
      commissionAmount: null,
      platformDiscountAmount: 500n,
    });
    const refundId = ids.next<'Refund'>();
    const { orderLineId } = o;
    const refunded = o.read(LATER, {
      refunds: [
        { refundId, lossBearer: 'seller', ledgerRecorded: true, lines: [{ orderLineId, goods }] },
      ],
      refundSales: [{ refundId, orderLineId, amount: 8000n }],
      ledgerCommission: 0n,
    });
    await record(refunded);
    const after = await rowOf(o.orderId);
    expect(after).toMatchObject({
      status: 'counted',
      netAmount: 100n - 174n,
      platformDiscountAmount: 0n,
    });
    // The same read again changes nothing.
    await record(refunded);
    expect(await rowOf(o.orderId)).toEqual(after);
  });

  it('never puts back what an owner said before the stored read, owner by owner', async () => {
    const o = await counted();
    const later = o.read(LATER);
    await record({
      ...later,
      fees: { value: { state: 'read', charges: [feeChargeOf(200n, currency)] }, readAt: LATER },
      // This owner was read earlier than the stored one.
      cashback: {
        value: [{ funding: 'PLATFORM', state: 'granted', amount: 900n, clawedBack: 0n, currency }],
        readAt: NOW.subtract({ minutes: 1 }),
      },
    });
    const stored = await rowOf(o.orderId);
    expect(stored).toMatchObject({ feeAmount: 200n, cashbackAmount: 0n, netAmount: net - 26n });
    await record(o.read(NOW));
    expect(await rowOf(o.orderId)).toEqual(stored);
  });

  it('follows the delivery cost: a refund of the delivery, then a cost nobody can tell', async () => {
    const o = await counted();
    await deliver(o, { refunded: 200n }, LATER);
    expect(await rowOf(o.orderId)).toMatchObject({
      deliveryResultAmount: -100n,
      netAmount: net - 200n,
    });
    await deliver(
      o,
      { fallback: { fleet: 'doordash_drive', price: null } },
      LATER.add({ minutes: 1 }),
    );
    const row = await rowOf(o.orderId);
    expect(row?.status).not.toBe('counted');
    expect(row?.netAmount).toBeNull();
    expect(row?.deliveryResultAmount).toBeNull();
  });

  it('passes over a ledger row of a seller order the sales facts do not know yet', async () => {
    const o = placed();
    await post(o.entry('commission', commission));
    expect(await rowOf(o.orderId)).toBeNull();
    await deliver(o);
    await record(o.read());
    expect(await rowOf(o.orderId)).toMatchObject({ status: 'counted', netAmount: net });
  });

  it('writes several orders of one batch, and a repeated or late writer loses nothing', async () => {
    const many = Array.from({ length: 30 }, () => placed());
    // Opposite orders at once: the rows are always locked in id order, so no deadlock.
    await Promise.all([
      record(...many.map((o) => o.read())),
      within(() =>
        deliveries.record(
          market,
          [...many].reverse().map((o) => ({ source: o.delivery(), readAt: NOW })),
        ),
      ),
    ]);
    for (const o of many) {
      expect(await rowOf(o.orderId)).toMatchObject({
        status: 'waiting',
        feeAmount: 174n,
        deliveryResultAmount: 100n,
      });
    }
  });

  it.each([
    ['the delivery first', true],
    ['the owners’ read first', false],
  ])('makes a second writer of an order wait and see the first: %s', async (_name, first) => {
    const o = placed();
    await o.sold();
    await post(o.entry('commission', commission));
    const written = gate();
    const release = gate();
    const write = (delivery: boolean): Promise<unknown> =>
      delivery
        ? deliveries.record(market, [{ source: o.delivery(), readAt: NOW }])
        : orders.record(market, [o.read()]);
    const holder = within(async () => {
      await write(first);
      written.open();
      await release.opened;
    });
    await written.opened;
    let settled = false;
    const second = within(() => write(!first)).finally(() => (settled = true));
    // Long enough to pass if nothing held it.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(settled).toBe(false);
    release.open();
    await Promise.all([holder, second]);
    expect(await rowOf(o.orderId)).toMatchObject({ status: 'counted', netAmount: net });
  });

  it('refuses another currency, a changed payment and figures that cannot be right', async () => {
    const o = await counted();
    const stored = await rowOf(o.orderId);
    await expect(record(o.read(LATER, { currency: 'EUR' }))).rejects.toThrow(RangeError);
    await expect(record(o.read(LATER, { paidAt: LATER }))).rejects.toThrow(ReportingFactConflict);
    const refundId = ids.next<'Refund'>();
    await expect(
      record(
        o.read(LATER, {
          refunds: [{ refundId, lossBearer: 'seller', ledgerRecorded: true, lines: [] }],
          refundSales: [{ refundId, orderLineId: o.orderLineId, amount: 8000n }],
        }),
      ),
    ).rejects.toThrow(RangeError);
    expect(await rowOf(o.orderId)).toEqual(stored);
  });

  it('keeps the Markets apart', async () => {
    const o = await counted();
    expect(await rowOf(o.orderId, other)).toBeNull();
  });

  it('refuses in the database a figure that does not add up', async () => {
    const o = await counted();
    const stored = await rowOf(o.orderId);
    const write = (data: object) =>
      within(() =>
        db.service.tx(market).reportingOrderNetRevenue.updateMany({
          where: { marketId: market.marketId, orderId: o.orderId },
          data,
        }),
      );
    const minus = (part: object, change: bigint) => ({ ...part, netAmount: net + change });
    for (const data of [
      { netAmount: net + 1n },
      { netAmount: null },
      { feeAmount: 175n },
      { status: 'waiting' },
      { status: 'waiting', netAmount: null },
      { status: 'nearly' },
      // An unknown part has no amount, and leaves the order out.
      { feeState: 'unknown' },
      { feeState: 'unknown', feeAmount: null },
      { status: 'unknown', netAmount: null, feeState: 'unknown' },
      { status: 'disputed', netAmount: null, feeState: 'disputed', feeAmount: null },
      // Only the delivery result may be a loss.
      minus({ feeAmount: -1n }, 175n),
      minus({ cashbackAmount: -1n }, 1n),
      minus({ platformRefundAmount: -1n }, 1n),
      minus({ lostDisputeAmount: -1n }, 1n),
      minus({ platformDiscountAmount: -1001n }, 1501n),
      minus({ commissionAmount: -1n }, -1n - commission),
      { gmvAmount: -1n },
      { gmvAmount: null },
      { courierSellerOrders: 2 },
      { sellerOrderIds: [] },
      { feeReadAt: null },
      // The identity has no UPDATE grant.
      { orderId: ids.next<'Order'>() },
      { paidDay: new Date('2032-05-02T00:00:00Z') },
    ]) {
      await expect(write(data)).rejects.toThrow();
    }
    expect(await rowOf(o.orderId)).toEqual(stored);
    // A rounding cent of a partial refund is no error.
    await write(minus({ platformDiscountAmount: -1n }, 501n));
    await expect(
      within(() =>
        db.service.tx(market).reportingOrderNetRevenue.deleteMany({
          where: { marketId: market.marketId, orderId: o.orderId },
        }),
      ),
    ).rejects.toThrow();
  });

  describe('credits given outside an order', () => {
    const credit = (over: Partial<PlatformCredit> = {}): PlatformCredit => ({
      source: 'promotions',
      creditId: ids.next<'PromotionCredit'>(),
      kind: 'referee-reward',
      currency,
      givenAt: PAID,
      amount: 1000n,
      takenBack: 0n,
      ...over,
    });
    const give = (value: PlatformCredit, readAt = NOW) =>
      within(() => credits.record(market, [{ value, readAt }]));
    const creditRows = (creditId: string, target = market) =>
      within(
        () =>
          db.service.tx(target).reportingPlatformCredit.findMany({
            where: { marketId: target.marketId, creditId },
            orderBy: { source: 'asc' },
          }),
        target,
      );

    it('keeps one row per credit of a module, with its latest read', async () => {
      const value = credit();
      await give(value);
      await give(value);
      const at = new Date(NOW.epochMilliseconds);
      expect(await creditRows(value.creditId)).toEqual([
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          source: 'promotions',
          creditId: value.creditId,
          kind: 'referee-reward',
          currency,
          givenAt: new Date(PAID.epochMilliseconds),
          givenDay: new Date('2032-05-01T00:00:00Z'),
          amount: 1000n,
          takenBackAmount: 0n,
          readAt: at,
          recordedAt: at,
        },
      ]);
      await give({ ...value, takenBack: 400n }, LATER);
      await give(value);
      // The same id from another module is another credit.
      await give({ ...value, source: 'wallet', kind: 'admin-credit', amount: 5n });
      expect(await creditRows(value.creditId)).toMatchObject([
        { source: 'promotions', amount: 1000n, takenBackAmount: 400n },
        { source: 'wallet', amount: 5n, takenBackAmount: 0n },
      ]);
      expect(await creditRows(value.creditId, other)).toEqual([]);
    });

    it('refuses a changed identity, another currency and a malformed amount', async () => {
      const value = credit();
      await give(value);
      for (const changed of [{ kind: 'referrer-reward' }, { givenAt: LATER }] as const) {
        await expect(give({ ...value, ...changed }, LATER)).rejects.toThrow(ReportingFactConflict);
      }
      await expect(give({ ...value, currency: 'EUR' })).rejects.toThrow(RangeError);
      await expect(give({ ...value, takenBack: 1001n })).rejects.toThrow(RangeError);
      const write = (data: object) =>
        within(() =>
          db.service.tx(market).reportingPlatformCredit.updateMany({
            where: { marketId: market.marketId, creditId: value.creditId },
            data,
          }),
        );
      for (const data of [
        { takenBackAmount: 1001n },
        { takenBackAmount: -1n },
        { amount: -1n },
        { kind: 'admin-credit' },
        { givenDay: new Date('2032-05-02T00:00:00Z') },
      ]) {
        await expect(write(data)).rejects.toThrow();
      }
      const insert = (over: object) =>
        within(() =>
          db.service.tx(market).reportingPlatformCredit.create({
            data: {
              marketId: market.marketId,
              tenantId: market.tenantId,
              source: 'promotions',
              creditId: ids.next<'PromotionCredit'>(),
              kind: 'referee-reward',
              currency,
              givenAt: new Date(PAID.epochMilliseconds),
              givenDay: new Date('2032-05-01T00:00:00Z'),
              amount: 1n,
              takenBackAmount: 0n,
              readAt: new Date(NOW.epochMilliseconds),
              recordedAt: new Date(NOW.epochMilliseconds),
              ...over,
            },
          }),
        );
      await insert({});
      await expect(insert({ kind: 'cashback' })).rejects.toThrow();
      await expect(insert({ kind: 'admin-credit' })).rejects.toThrow();
      await expect(insert({ source: 'wallet' })).rejects.toThrow();
      await insert({ source: 'wallet-points', kind: 'points-reward' });
      await expect(insert({ source: 'wallet', kind: 'points-reward' })).rejects.toThrow();
      await expect(insert({ source: 'wallet-points', kind: 'admin-credit' })).rejects.toThrow();
      expect(await creditRows(value.creditId)).toMatchObject([
        { kind: 'referee-reward', amount: 1000n, takenBackAmount: 0n },
      ]);
    });
  });
});
