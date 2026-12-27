import { ok, parseId, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { FactRecorder } from '../../src/modules/reporting/application/fact-recorder';
import { ReportingFactConflict } from '../../src/modules/reporting/application/ports/fact-store';
import {
  UNKNOWN_CATEGORY,
  type MarketDay,
  type RefundFact,
  type SellerOrderFact,
} from '../../src/modules/reporting/domain/facts';
import { PrismaFactStore } from '../../src/modules/reporting/infrastructure/prisma-fact-store';
import {
  sellerTaxFactOf,
  sellerTaxRows,
  type SellerTaxSource,
} from '../../src/modules/reporting/domain/seller-tax';
import { PrismaSellerTaxReader } from '../../src/modules/reporting/infrastructure/prisma-seller-tax-reader';
import { PrismaRollupStore } from '../../src/modules/reporting/infrastructure/prisma-rollup-store';
import { sellerTaxSourceOf } from '../support/seller-tax-source';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { reportingFactsOwnerTestDatabaseUrl, reportingFactsTestDatabaseUrl } from './test-database';

// Reporting's facts and daily rollups on PostgreSQL as the application role (dashboards upgrade
// phase 3, PR 9): a seller order counts on the day of each of its instants in the Market's zone,
// a refund on its own day as negative entries, a fact recorded again converges, a fact that moves
// to another day leaves nothing on the old one, another Market never sees the rows, the CHECKs hold
// the signs and the role cannot rewrite a fact's keys.

const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const DENIED = '42501';
const CHECK = '23514';
let counter = 0;
const idOf = <T extends string>(): Id<T> => {
  const parsed = parseId<T>(
    uuidV7(Date.now() + counter++, crypto.getRandomValues(new Uint8Array(10))),
  );
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const at = (text: string) => Temporal.Instant.from(text);

describe.each(TEST_MARKETS)('reporting facts and rollups in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCIES[code] as string;
  let db: Persistence;
  let owner: Client;
  let app: Client;
  let recorder: FactRecorder;

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: reportingFactsTestDatabaseUrl() });
    owner = new Client({ connectionString: reportingFactsOwnerTestDatabaseUrl() });
    app = new Client({ connectionString: reportingFactsTestDatabaseUrl() });
    await Promise.all([owner.connect(), app.connect()]);
    const now = () => Temporal.Now.instant();
    recorder = new FactRecorder({
      facts: new PrismaFactStore(db.service, now),
      rollups: new PrismaRollupStore(db.service, now),
      zone: {
        zoneOf: (target: MarketContext) => ZONES[target.marketId] as string,
        currencyOf: (target: MarketContext) => CURRENCIES[target.marketId] as string,
      },
    });
  });
  afterAll(async () => {
    await Promise.all([owner.end(), app.end()]);
    await db.close();
  });

  const within = <T>(target: MarketContext, work: () => Promise<T>) =>
    db.unitOfWork.run(target, async () => ok(await work()), { isolation: 'serializable' });

  const sellerDays = async (sellerId: string) =>
    (
      await owner.query<{
        market_id: string;
        day: string;
        currency: string;
        orders_paid: number;
        goods_amount: string;
        goods_tax_amount: string;
        orders_shipped: number;
        orders_shipped_on_time: number;
        refunds: number;
        refund_goods_amount: string;
        refund_shipping_amount: string;
      }>(
        `SELECT market_id, to_char(market_day, 'YYYY-MM-DD') AS day, currency, orders_paid,
                goods_amount, goods_tax_amount, orders_shipped, orders_shipped_on_time, refunds,
                refund_goods_amount, refund_shipping_amount
           FROM reporting.daily_seller_sales WHERE seller_id = $1 ORDER BY market_day`,
        [sellerId],
      )
    ).rows;
  const categoryDays = async (sellerId: string) =>
    (
      await owner.query<{
        day: string;
        category_id: string;
        orders: number;
        sales_amount: string;
        refund_amount: string;
        refund_units: number;
      }>(
        `SELECT to_char(market_day, 'YYYY-MM-DD') AS day, category_id, orders, sales_amount,
                refund_amount, refund_units
           FROM reporting.daily_category_sales WHERE seller_id = $1
          ORDER BY market_day, category_id`,
        [sellerId],
      )
    ).rows;

  const sellerOrder = (
    sellerId: Id<'Seller'>,
    overrides: Partial<SellerOrderFact> = {},
  ): SellerOrderFact => ({
    sellerOrderId: idOf<'SellerOrder'>(),
    orderId: idOf<'Order'>(),
    sellerId,
    currency,
    goods: { amount: 2200n, tax: 200n },
    units: 2,
    shipping: { amount: 550n, tax: 50n },
    // 23:30 UTC on 21 Nov is 22 Nov in Brisbane and in Tokyo.
    paidAt: at('2026-11-21T23:30:00Z'),
    cancelledAt: null,
    shippedAt: null,
    shippedOnTime: null,
    deliveredAt: null,
    delivery: { method: 'instant', state: null },
    platformTax: { shippingTaxRecorded: true, platformRegistered: null },
    buyerFirst: { order: null, withSeller: null },
    ...overrides,
  });

  const allGoods = (order: SellerOrderFact) => [
    { categoryId: UNKNOWN_CATEGORY, goods: order.goods, units: order.units },
  ];

  it('records a paid seller order on its Market day, with its goods by category', async () => {
    const sellerId = idOf<'Seller'>();
    const food = idOf<'Category'>();
    const drink = idOf<'Category'>();
    const order = sellerOrder(sellerId);
    await within(market, () =>
      recorder.recordSellerOrder(
        market,
        order,
        [
          { categoryId: food, goods: { amount: 1100n, tax: 100n }, units: 1 },
          { categoryId: drink, goods: { amount: 1100n, tax: 100n }, units: 1 },
        ],
        sellerTaxSourceOf(order),
      ),
    );

    expect(await sellerDays(sellerId)).toEqual([
      expect.objectContaining({
        market_id: code,
        day: '2026-11-22',
        currency,
        orders_paid: 1,
        goods_amount: '2200',
        goods_tax_amount: '200',
      }),
    ]);
    expect((await categoryDays(sellerId)).map((row) => [row.orders, row.sales_amount])).toEqual([
      [1, '1100'],
      [1, '1100'],
    ]);
  });

  it('converges when recorded again, and leaves nothing on a day a fact moved away from', async () => {
    const sellerId = idOf<'Seller'>();
    const category = idOf<'Category'>();
    const goods = [{ categoryId: category, goods: { amount: 2200n, tax: 200n }, units: 2 }];
    const order = sellerOrder(sellerId);
    await within(market, () =>
      recorder.recordSellerOrder(market, order, goods, sellerTaxSourceOf(order)),
    );
    await within(market, () =>
      recorder.recordSellerOrder(market, order, goods, sellerTaxSourceOf(order)),
    );
    expect(await sellerDays(sellerId)).toHaveLength(1);

    // The owner's state now says it was paid two days later and shipped on time on 25 Nov.
    const moved = {
      ...order,
      paidAt: at('2026-11-23T03:00:00Z'),
      shippedAt: at('2026-11-25T03:00:00Z'),
      shippedOnTime: true,
    };
    await within(market, () =>
      recorder.recordSellerOrder(market, moved, goods, sellerTaxSourceOf(moved)),
    );

    expect(
      (await sellerDays(sellerId)).map((row) => [
        row.day,
        row.orders_paid,
        row.orders_shipped,
        row.orders_shipped_on_time,
      ]),
    ).toEqual([
      ['2026-11-23', 1, 0, 0],
      ['2026-11-25', 0, 1, 1],
    ]);
    expect((await categoryDays(sellerId)).map((row) => row.day)).toEqual(['2026-11-23']);
  });

  it('records a refund on its own day as negative goods, leaving the order day as it was', async () => {
    const sellerId = idOf<'Seller'>();
    const category = idOf<'Category'>();
    const order = sellerOrder(sellerId);
    await within(market, () =>
      recorder.recordSellerOrder(
        market,
        order,
        [{ categoryId: category, goods: { amount: 2200n, tax: 200n }, units: 2 }],
        sellerTaxSourceOf(order),
      ),
    );
    const refund: RefundFact = {
      refundId: idOf<'Refund'>(),
      orderId: order.orderId,
      sellerOrderId: order.sellerOrderId,
      sellerId,
      currency,
      total: { amount: 1650n, tax: 150n },
      shipping: { amount: 550n, tax: 50n },
      refundedAt: at('2026-11-26T01:00:00Z'),
    };
    const goods = [{ categoryId: category, goods: { amount: 1100n, tax: 100n }, units: 1 }];
    await within(market, () =>
      recorder.recordRefund(market, refund, goods, sellerTaxSourceOf(refund)),
    );
    await within(market, () =>
      recorder.recordRefund(market, refund, goods, sellerTaxSourceOf(refund)),
    );

    expect(
      (await sellerDays(sellerId)).map((row) => [
        row.day,
        row.orders_paid,
        row.goods_amount,
        row.refunds,
        row.refund_goods_amount,
        row.refund_shipping_amount,
      ]),
    ).toEqual([
      ['2026-11-22', 1, '2200', 0, '0', '0'],
      ['2026-11-26', 0, '0', 1, '-1100', '-550'],
    ]);
    expect(
      (await categoryDays(sellerId)).map((row) => [
        row.day,
        row.sales_amount,
        row.refund_amount,
        row.refund_units,
      ]),
    ).toEqual([
      ['2026-11-22', '2200', '0', 0],
      ['2026-11-26', '0', '-1100', -1],
    ]);
  });

  it('keeps every row in its Market', async () => {
    const sellerId = idOf<'Seller'>();
    const order = sellerOrder(sellerId);
    await within(market, () =>
      recorder.recordSellerOrder(market, order, allGoods(order), sellerTaxSourceOf(order)),
    );
    const seen = await within(other, () =>
      db.service
        .tx(other)
        .reportingDailySellerSales.findMany({ where: { marketId: other.marketId, sellerId } }),
    );
    expect(seen.ok && seen.value).toEqual([]);
    expect((await sellerDays(sellerId)).map((row) => row.market_id)).toEqual([code]);
  });

  it('refuses a refund entry with a positive amount (CHECK)', async () => {
    await expect(
      owner.query(
        `INSERT INTO reporting.sales_entries (market_id, tenant_id, kind, source_id, category_id,
           order_id, seller_order_id, seller_id, currency, market_day, amount, tax_amount, units,
           recorded_at)
         VALUES ($1, $2, 'refund', $3, $3, $3, $3, $3, $4, '2026-11-22', 10, 0, -1, now())`,
        [market.marketId, market.tenantId, idOf(), currency],
      ),
    ).rejects.toMatchObject({ code: CHECK });
  });

  it('lets the application role rewrite the measures of a fact but never its keys', async () => {
    const sellerId = idOf<'Seller'>();
    const order = sellerOrder(sellerId);
    await within(market, () =>
      recorder.recordSellerOrder(market, order, allGoods(order), sellerTaxSourceOf(order)),
    );
    await expect(
      app.query(`UPDATE reporting.seller_orders SET seller_id = $1 WHERE seller_order_id = $2`, [
        idOf(),
        order.sellerOrderId,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      app.query(`DELETE FROM reporting.seller_orders WHERE seller_order_id = $1`, [
        order.sellerOrderId,
      ]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('refuses a fact that names another seller or currency, and goods that do not add up', async () => {
    const sellerId = idOf<'Seller'>();
    const order = sellerOrder(sellerId);
    await within(market, () =>
      recorder.recordSellerOrder(market, order, allGoods(order), sellerTaxSourceOf(order)),
    );

    const moved = { ...order, sellerId: idOf<'Seller'>() };
    await expect(
      within(market, () =>
        recorder.recordSellerOrder(market, moved, allGoods(moved), sellerTaxSourceOf(moved)),
      ),
    ).rejects.toThrow(ReportingFactConflict);
    const refund: RefundFact = {
      refundId: idOf<'Refund'>(),
      orderId: order.orderId,
      sellerOrderId: order.sellerOrderId,
      sellerId: idOf<'Seller'>(),
      currency,
      total: { amount: 1100n, tax: 100n },
      shipping: { amount: 0n, tax: 0n },
      refundedAt: at('2026-11-26T01:00:00Z'),
    };
    const refundGoods = [{ categoryId: UNKNOWN_CATEGORY, goods: refund.total, units: 1 }];
    await expect(
      within(market, () =>
        recorder.recordRefund(market, refund, refundGoods, sellerTaxSourceOf(refund)),
      ),
    ).rejects.toThrow(ReportingFactConflict);
    await expect(
      within(market, () =>
        recorder.recordSellerOrder(
          market,
          { ...order, currency: 'NZD' },
          [],
          sellerTaxSourceOf({ ...order, currency: 'NZD' }),
        ),
      ),
    ).rejects.toThrow(RangeError);
    await expect(
      within(market, () => recorder.recordSellerOrder(market, order, [], sellerTaxSourceOf(order))),
    ).rejects.toThrow(RangeError);

    // Nothing moved: the first seller still holds its day.
    expect((await sellerDays(sellerId)).map((row) => row.orders_paid)).toEqual([1]);
    expect(await sellerDays(moved.sellerId)).toEqual([]);
  });

  it('refuses a seller order that differs from a refund recorded before it', async () => {
    const sellerId = idOf<'Seller'>();
    const order = sellerOrder(sellerId);
    const early: RefundFact = {
      refundId: idOf<'Refund'>(),
      orderId: order.orderId,
      sellerOrderId: order.sellerOrderId,
      sellerId: idOf<'Seller'>(),
      currency,
      total: { amount: 1100n, tax: 100n },
      shipping: { amount: 0n, tax: 0n },
      refundedAt: at('2026-11-26T01:00:00Z'),
    };
    await within(market, () =>
      recorder.recordRefund(
        market,
        early,
        [{ categoryId: UNKNOWN_CATEGORY, goods: early.total, units: 1 }],
        sellerTaxSourceOf(early),
      ),
    );
    await expect(
      within(market, () =>
        recorder.recordSellerOrder(market, order, allGoods(order), sellerTaxSourceOf(order)),
      ),
    ).rejects.toThrow(ReportingFactConflict);
    expect(await sellerDays(sellerId)).toEqual([]);
  });

  describe('delivery method and state (dashboards v2)', () => {
    // A region of this Market's `shipping.postcodeRegions` (AU QLD, ZZ ZA).
    const state = code === 'AU' ? 'QLD' : 'ZA';
    const deliveryOf = async (sellerOrderId: string) =>
      (
        await owner.query<{ method: string | null; state: string | null }>(
          `SELECT delivery_method AS method, delivery_state AS state
             FROM reporting.seller_orders WHERE seller_order_id = $1`,
          [sellerOrderId],
        )
      ).rows;

    it('records a delivery and a pickup with their state, again idempotently, outside the rollups', async () => {
      const sellerId = idOf<'Seller'>();
      const delivered = sellerOrder(sellerId, { delivery: { method: 'same_day', state } });
      const pickup = sellerOrder(sellerId, { delivery: { method: 'pickup', state } });
      for (let round = 0; round < 2; round += 1) {
        await within(market, () =>
          recorder.recordBatch(market, {
            sellerOrders: [delivered, pickup].map((order) => ({
              order,
              goods: allGoods(order),
              tax: sellerTaxSourceOf(order),
            })),
            refunds: [],
          }),
        );
      }
      expect(await deliveryOf(delivered.sellerOrderId)).toEqual([{ method: 'same_day', state }]);
      expect(await deliveryOf(pickup.sellerOrderId)).toEqual([{ method: 'pickup', state }]);
      // Not a rollup key: one seller day, both orders in it.
      expect((await sellerDays(sellerId)).map((row) => row.orders_paid)).toEqual([2]);
    });

    it('keeps an unknown state null and a known state as first recorded', async () => {
      const sellerId = idOf<'Seller'>();
      const unknown = sellerOrder(sellerId, { delivery: { method: 'instant', state: null } });
      await within(market, () =>
        recorder.recordSellerOrder(market, unknown, allGoods(unknown), sellerTaxSourceOf(unknown)),
      );
      expect(await deliveryOf(unknown.sellerOrderId)).toEqual([{ method: 'instant', state: null }]);

      const known = sellerOrder(sellerId, { delivery: { method: 'pickup', state } });
      await within(market, () =>
        recorder.recordSellerOrder(market, known, allGoods(known), sellerTaxSourceOf(known)),
      );
      // A later read no longer knows it (a removed quote), or gives another (the store moved).
      const later = code === 'AU' ? 'NSW' : 'ZB';
      for (const read of [null, later]) {
        const again = { ...known, delivery: { method: 'pickup' as const, state: read } };
        await within(market, () =>
          recorder.recordSellerOrder(market, again, allGoods(again), sellerTaxSourceOf(again)),
        );
        expect(await deliveryOf(known.sellerOrderId)).toEqual([{ method: 'pickup', state }]);
      }
    });

    it('refuses a malformed state in the recorder and in the CHECK, and lets the role write both', async () => {
      const sellerId = idOf<'Seller'>();
      const bad = sellerOrder(sellerId, { delivery: { method: 'instant', state: '4000' } });
      await expect(
        within(market, () =>
          recorder.recordSellerOrder(market, bad, allGoods(bad), sellerTaxSourceOf(bad)),
        ),
      ).rejects.toThrow(RangeError);
      const order = sellerOrder(sellerId);
      await within(market, () =>
        recorder.recordSellerOrder(market, order, allGoods(order), sellerTaxSourceOf(order)),
      );
      for (const [method, value] of [
        ['instant', 'q1'],
        ['instant', 'Q-1'],
        ['courier', null],
        [null, state],
      ] as const) {
        await expect(
          owner.query(
            `UPDATE reporting.seller_orders SET delivery_method = $1, delivery_state = $2
              WHERE seller_order_id = $3`,
            [method, value, order.sellerOrderId],
          ),
        ).rejects.toMatchObject({ code: CHECK });
      }
      const updated = await app.query(
        `UPDATE reporting.seller_orders SET delivery_method = 'scheduled', delivery_state = $1
          WHERE seller_order_id = $2`,
        [state, order.sellerOrderId],
      );
      expect(updated.rowCount).toBe(1);
      expect(await deliveryOf(order.sellerOrderId)).toEqual([{ method: 'scheduled', state }]);
    });
  });

  describe('buyer-first flags (dashboards v2)', () => {
    const FIRST = { order: true, withSeller: true };
    const RETURNING = { order: false, withSeller: false };
    const NEW_TO_SELLER = { order: false, withSeller: true };
    const UNKNOWN = { order: null, withSeller: null };
    const flagsOf = async (sellerOrderId: string) =>
      (
        await owner.query<{ order: boolean | null; withSeller: boolean | null }>(
          `SELECT buyer_first_order AS "order", buyer_first_with_seller AS "withSeller"
             FROM reporting.seller_orders WHERE seller_order_id = $1`,
          [sellerOrderId],
        )
      ).rows;
    const record = (order: SellerOrderFact) =>
      within(market, () =>
        recorder.recordSellerOrder(market, order, allGoods(order), sellerTaxSourceOf(order)),
      );

    it('stores the two flags as ordering reports them, outside the rollups', async () => {
      const sellerId = idOf<'Seller'>();
      const facts = [FIRST, RETURNING, NEW_TO_SELLER].map((buyerFirst) =>
        sellerOrder(sellerId, { buyerFirst }),
      );
      for (const fact of facts) await record(fact);
      expect(await flagsOf(facts[0]!.sellerOrderId)).toEqual([FIRST]);
      expect(await flagsOf(facts[1]!.sellerOrderId)).toEqual([RETURNING]);
      expect(await flagsOf(facts[2]!.sellerOrderId)).toEqual([NEW_TO_SELLER]);
      // Not a rollup key: one seller day, the three orders in it.
      expect((await sellerDays(sellerId)).map((row) => row.orders_paid)).toEqual([3]);
    });

    it('keeps unknown flags null, fills them once known, and never changes a known flag', async () => {
      const sellerId = idOf<'Seller'>();
      const unpaid = sellerOrder(sellerId, { paidAt: null });
      await record(unpaid);
      expect(await flagsOf(unpaid.sellerOrderId)).toEqual([UNKNOWN]);

      // Paid before ordering recorded them: unknown, and stays so on a second read.
      const legacy = sellerOrder(sellerId);
      await record(legacy);
      await record(legacy);
      expect(await flagsOf(legacy.sellerOrderId)).toEqual([UNKNOWN]);

      // Paid later: the worker writes the flags with the payment.
      await record({ ...unpaid, paidAt: at('2026-11-22T01:00:00Z'), buyerFirst: NEW_TO_SELLER });
      expect(await flagsOf(unpaid.sellerOrderId)).toEqual([NEW_TO_SELLER]);

      // A later read that no longer knows them, or says otherwise, leaves the first record.
      const known = sellerOrder(sellerId, { buyerFirst: FIRST });
      await record(known);
      for (const buyerFirst of [UNKNOWN, RETURNING, NEW_TO_SELLER]) {
        await record({ ...known, buyerFirst });
        expect(await flagsOf(known.sellerOrderId)).toEqual([FIRST]);
      }
    });

    it('refuses contradictory flags in the recorder and in the CHECK, and lets the role write both', async () => {
      const sellerId = idOf<'Seller'>();
      for (const bad of [
        sellerOrder(sellerId, { buyerFirst: { order: true, withSeller: null } }),
        sellerOrder(sellerId, { buyerFirst: { order: true, withSeller: false } }),
        sellerOrder(sellerId, { paidAt: null, buyerFirst: RETURNING }),
      ]) {
        await expect(record(bad)).rejects.toThrow(RangeError);
      }
      const order = sellerOrder(sellerId);
      await record(order);
      for (const [first, withSeller] of [
        [true, null],
        [null, false],
        [true, false],
      ] as const) {
        await expect(
          owner.query(
            `UPDATE reporting.seller_orders
                SET buyer_first_order = $1, buyer_first_with_seller = $2
              WHERE seller_order_id = $3`,
            [first, withSeller, order.sellerOrderId],
          ),
        ).rejects.toMatchObject({ code: CHECK });
      }
      const unpaid = sellerOrder(sellerId, { paidAt: null });
      await record(unpaid);
      await expect(
        owner.query(
          `UPDATE reporting.seller_orders SET buyer_first_order = false, buyer_first_with_seller = false
            WHERE seller_order_id = $1`,
          [unpaid.sellerOrderId],
        ),
      ).rejects.toMatchObject({ code: CHECK });
      const updated = await app.query(
        `UPDATE reporting.seller_orders SET buyer_first_order = false, buyer_first_with_seller = true
          WHERE seller_order_id = $1`,
        [order.sellerOrderId],
      );
      expect(updated.rowCount).toBe(1);
      expect(await flagsOf(order.sellerOrderId)).toEqual([NEW_TO_SELLER]);
    });

    it('holds no customer or account id anywhere in reporting', async () => {
      // The named exceptions are two flags and a money amount; every other such column is refused.
      const columns = await owner.query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns
          WHERE table_schema = 'reporting'
            AND (column_name ~ '(account|customer|buyer|shopper)' AND column_name NOT IN ('buyer_first_order', 'buyer_first_with_seller', 'buyer_paid_amount'))`,
      );
      expect(columns.rows).toEqual([]);
    });
  });

  describe("the sellers' tax (tax section PR 2.1)", () => {
    /** Behind the Market's own zone in both Markets, so the seller's day is the day before. */
    const zone = code === 'AU' ? 'Australia/Perth' : 'Europe/Berlin';
    // 14:30 UTC on 5 Dec: 6 Dec 00:30 in Brisbane and 23:30 in Tokyo, 5 Dec 22:30 in Perth.
    const paidAt = at(code === 'AU' ? '2026-12-05T14:30:00Z' : '2026-12-05T16:30:00Z');
    const line = (amount: bigint, tax: bigint, rateBps: number | null) => ({
      goods: { amount, tax },
      rateBps,
      platformDiscount: 0n,
    });
    const source = (overrides: Partial<SellerTaxSource> = {}): SellerTaxSource => ({
      sellerRegistered: true,
      sellerZone: zone,
      lines: [line(1650n, 200n, 1500), line(550n, 0n, 0)],
      ...overrides,
    });
    const record = (order: SellerOrderFact, tax: SellerTaxSource) =>
      within(market, () => recorder.recordSellerOrder(market, order, allGoods(order), tax));
    const refundOf = (order: SellerOrderFact, refundedAt: string): RefundFact => ({
      refundId: idOf<'Refund'>(),
      orderId: order.orderId,
      sellerOrderId: order.sellerOrderId,
      sellerId: order.sellerId,
      currency,
      total: { amount: 1650n, tax: 150n },
      shipping: { amount: 550n, tax: 50n },
      refundedAt: at(refundedAt),
    });
    const recordRefund = (refund: RefundFact, tax: SellerTaxSource) =>
      within(market, () =>
        recorder.recordRefund(
          market,
          refund,
          [{ categoryId: UNKNOWN_CATEGORY, goods: { amount: 1100n, tax: 100n }, units: 1 }],
          tax,
        ),
      );
    const taxFacts = async (sellerId: string) =>
      (
        await owner.query<Record<string, unknown>>(
          `SELECT market_id AS market, kind, source_id AS source, seller_zone AS zone,
                  to_char(seller_day, 'YYYY-MM-DD') AS day, seller_status AS status,
                  tax_recorded AS recorded, taxable_amount AS taxable, tax_free_amount AS free,
                  unregistered_amount AS unregistered, unrecorded_amount AS unrecorded,
                  tax_amount AS tax
             FROM reporting.seller_tax_facts WHERE seller_id = $1 ORDER BY kind, seller_day`,
          [sellerId],
        )
      ).rows;
    const groupsOf = async (sellerId: string, from: string, to: string, target = market) => {
      const read = await db.unitOfWork.run(
        target,
        async () =>
          ok(
            await new PrismaSellerTaxReader(db.service).groups(
              target,
              CURRENCIES[target.marketId] as string,
              { from: from as MarketDay, to: to as MarketDay },
            ),
          ),
        { readOnly: true },
      );
      if (!read.ok) throw new Error('read');
      return read.value.filter((group) => group.sellerId === sellerId);
    };

    it("keeps each sale and refund on the seller's own day, in the zone it had then", async () => {
      const sellerId = idOf<'Seller'>();
      const order = sellerOrder(sellerId, { paidAt });
      await record(order, source());
      const refund = refundOf(order, '2026-12-08T03:00:00Z');
      await recordRefund(refund, source({ lines: [line(1100n, 100n, 1000)] }));
      const expected = [
        {
          market: code,
          kind: 'refund',
          source: refund.refundId,
          zone,
          day: '2026-12-08',
          status: 'registered',
          recorded: true,
          taxable: '1100',
          free: '0',
          unregistered: '0',
          unrecorded: '0',
          tax: '100',
        },
        {
          market: code,
          kind: 'sale',
          source: order.sellerOrderId,
          zone,
          day: '2026-12-05',
          status: 'registered',
          recorded: true,
          taxable: '1650',
          free: '550',
          unregistered: '0',
          unrecorded: '0',
          tax: '200',
        },
      ];
      expect(await taxFacts(sellerId)).toEqual(expected);
      // The day of the sales report is the Market's.
      expect((await sellerDays(sellerId))[0]?.day).toBe('2026-12-06');

      // Recorded again after the seller moved: the same rows, in the zone of the first record.
      await record(order, source({ sellerZone: 'Pacific/Auckland' }));
      await recordRefund(refund, source({ sellerZone: null, lines: [line(1100n, 100n, 1000)] }));
      expect(await taxFacts(sellerId)).toEqual(expected);
    });

    it("counts a seller without a zone in the Market's, and an unpaid order not at all", async () => {
      const sellerId = idOf<'Seller'>();
      const order = sellerOrder(sellerId, { paidAt: null });
      await record(order, source({ sellerZone: null }));
      expect(await taxFacts(sellerId)).toEqual([]);
      await record({ ...order, paidAt }, source({ sellerZone: null }));
      expect(await taxFacts(sellerId)).toMatchObject([
        { kind: 'sale', zone: ZONES[code], day: '2026-12-06' },
      ]);
    });

    it('reads a period as two rows when the status changed, refunds in their own period', async () => {
      const sellerId = idOf<'Seller'>();
      const before = sellerOrder(sellerId, {
        paidAt: at('2027-01-05T03:00:00Z'),
        goods: { amount: 2200n, tax: 0n },
      });
      const after = sellerOrder(sellerId, { paidAt: at('2027-01-20T03:00:00Z') });
      const untaxed = sellerOrder(sellerId, {
        paidAt: at('2027-01-21T03:00:00Z'),
        goods: { amount: 2200n, tax: 0n },
      });
      await record(before, source({ sellerRegistered: false, lines: [line(2200n, 0n, 0)] }));
      await record(after, source());
      // Placed before tax was saved: counted, and never as a tax of 0.
      await record(untaxed, source({ sellerRegistered: null, lines: [line(2200n, 0n, null)] }));
      await recordRefund(
        refundOf(after, '2027-02-02T03:00:00Z'),
        source({ lines: [line(1100n, 100n, 1000)] }),
      );
      const none = {
        documents: 0,
        withoutTax: 0,
        taxable: 0n,
        taxFree: 0n,
        unregistered: 0n,
        unrecorded: 0n,
        tax: 0n,
      };
      const january = sellerTaxRows(await groupsOf(sellerId, '2027-01-01', '2027-01-31'));
      expect(january).toEqual([
        {
          sellerId,
          status: 'registered',
          sales: { ...none, documents: 1, taxable: 1650n, taxFree: 550n, tax: 200n },
          refunds: none,
        },
        {
          sellerId,
          status: 'not-registered',
          sales: { ...none, documents: 1, unregistered: 2200n },
          refunds: none,
        },
        {
          sellerId,
          status: 'unknown',
          sales: { ...none, documents: 1, withoutTax: 1, unrecorded: 2200n },
          refunds: none,
        },
      ]);
      expect(sellerTaxRows(await groupsOf(sellerId, '2027-02-01', '2027-02-28'))).toEqual([
        {
          sellerId,
          status: 'registered',
          sales: none,
          refunds: { ...none, documents: 1, taxable: 1100n, tax: 100n },
        },
      ]);
      expect(await groupsOf(sellerId, '2027-01-01', '2027-02-28', other)).toEqual([]);
    });

    it("adds up one seller's days for its own warning: never another seller's, currency or Market's", async () => {
      const sellerId = idOf<'Seller'>();
      const daysOf = async (from: string, to: string, target = market, money = currency) => {
        const read = await db.unitOfWork.run(
          target,
          async () =>
            ok(
              await new PrismaSellerTaxReader(db.service).sellerDays(target, sellerId, money, {
                from: from as MarketDay,
                to: to as MarketDay,
              }),
            ),
          { readOnly: true },
        );
        if (!read.ok) throw new Error('read');
        return read.value;
      };
      const order = sellerOrder(sellerId, { paidAt });
      await record(order, source());
      await record(sellerOrder(sellerId, { paidAt }), source());
      await recordRefund(
        refundOf(order, '2026-12-08T03:00:00Z'),
        source({ lines: [line(1100n, 100n, 1000)] }),
      );
      await record(sellerOrder(idOf<'Seller'>(), { paidAt }), source());

      const none = { unregistered: 0n, unrecorded: 0n };
      const sales = {
        ...{ day: '2026-12-05', status: 'registered', kind: 'sale' },
        ...{ ...none, taxable: 3300n, taxFree: 1100n, tax: 400n },
      };
      const refunds = {
        ...{ day: '2026-12-08', status: 'registered', kind: 'refund' },
        ...{ ...none, taxable: 1100n, taxFree: 0n, tax: 100n },
      };
      const all = await daysOf('2026-12-05', '2026-12-08');
      expect([...all].sort((a, b) => (a.day < b.day ? -1 : 1))).toEqual([sales, refunds]);
      expect(await daysOf('2026-12-05', '2026-12-05')).toEqual([sales]);
      expect(await daysOf('2026-12-06', '2026-12-07')).toEqual([]);
      expect(await daysOf('2026-12-05', '2026-12-08', other)).toEqual([]);
      expect(await daysOf('2026-12-05', '2026-12-08', market, 'XXX')).toEqual([]);
    });

    it('has no tax fact for a refund of the delivery only', async () => {
      const sellerId = idOf<'Seller'>();
      const order = sellerOrder(sellerId, { paidAt });
      const { refundId, ...rest } = refundOf(order, '2026-12-08T03:00:00Z');
      const delivery = { ...rest, refundId, total: rest.shipping };
      await within(market, () =>
        recorder.recordRefund(market, delivery, [], source({ lines: [] })),
      );
      expect((await sellerDays(sellerId)).map((row) => row.refunds)).toEqual([1]);
      expect(await taxFacts(sellerId)).toEqual([]);
    });

    it('refuses tax lines that do not add up and a fact stored for another seller', async () => {
      const sellerId = idOf<'Seller'>();
      const order = sellerOrder(sellerId, { paidAt });
      for (const lines of [[line(2199n, 200n, 1000)], [line(2200n, 199n, 1000)], []])
        await expect(record(order, source({ lines }))).rejects.toThrow(RangeError);
      expect(await taxFacts(sellerId)).toEqual([]);
      const refund = refundOf(order, '2026-12-08T03:00:00Z');
      await recordRefund(refund, source({ lines: [line(1100n, 100n, 1000)] }));
      const stored = new PrismaFactStore(db.service, () => Temporal.Now.instant());
      await expect(
        within(market, async () => {
          await stored.putSellerTax(
            market,
            sellerTaxFactOf(
              {
                ...refund,
                kind: 'refund',
                sourceId: refund.refundId,
                sellerId: idOf<'Seller'>(),
                goods: { amount: 1100n, tax: 100n },
                occurredAt: refund.refundedAt,
              },
              source({ lines: [line(1100n, 100n, 1000)] }),
              zone,
            ),
            await stored.sellerTaxIdentity(market, 'refund', refund.refundId),
          );
        }),
      ).rejects.toThrow(ReportingFactConflict);
    });

    it('holds the parts in CHECKs, and keeps the keys and the zone from the application role', async () => {
      const sellerId = idOf<'Seller'>();
      const order = sellerOrder(sellerId, { paidAt });
      await record(order, source());
      const change = (client: Client, set: string) =>
        client.query(
          `UPDATE reporting.seller_tax_facts SET ${set} WHERE market_id = $1 AND source_id = $2`,
          [market.marketId, order.sellerOrderId],
        );
      for (const set of [
        "kind = 'other'",
        'seller_order_id = order_id',
        "seller_status = 'maybe'",
        "seller_zone = ''",
        'taxable_amount = -1',
        'tax_amount = taxable_amount + 1',
        // Only a seller who was not registered sells at 0 for that reason, and then for no other.
        'unregistered_amount = 1',
        "seller_status = 'not-registered'",
        // Goods without a saved tax are never called recorded.
        'unrecorded_amount = 1',
      ])
        await expect(change(owner, set)).rejects.toMatchObject({ code: CHECK });
      for (const set of [
        "kind = 'refund'",
        `seller_id = '${idOf<'Seller'>()}'`,
        "seller_zone = 'UTC'",
        "currency = 'USD'",
      ])
        await expect(change(app, set)).rejects.toMatchObject({ code: DENIED });
      await expect(
        app.query('DELETE FROM reporting.seller_tax_facts WHERE seller_id = $1', [sellerId]),
      ).rejects.toMatchObject({ code: DENIED });
      expect((await change(app, 'tax_amount = 1')).rowCount).toBe(1);
    });
  });
});
