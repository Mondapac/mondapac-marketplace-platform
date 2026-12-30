import { createHash } from 'node:crypto';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { FactRecorder } from '../../src/modules/reporting/application/fact-recorder';
import { OrderNetRevenueRecorder } from '../../src/modules/reporting/application/order-net-revenue-recorder';
import {
  marketDayOf,
  parseMarketDay,
  UNKNOWN_CATEGORY,
  type PlatformTaxFact,
  type RefundFact,
  type SellerOrderFact,
} from '../../src/modules/reporting/domain/facts';
import type { MonthEndMonth } from '../../src/modules/reporting/domain/month-end';
import type { MonthEndFigures } from '../../src/modules/reporting/domain/month-end-figures';
import { PrismaCourierInvoiceStore } from '../../src/modules/reporting/infrastructure/prisma-courier-invoice-store';
import { PrismaFactStore } from '../../src/modules/reporting/infrastructure/prisma-fact-store';
import { PrismaLedgerFactStore } from '../../src/modules/reporting/infrastructure/prisma-ledger-fact-store';
import { PrismaMonthEndReader } from '../../src/modules/reporting/infrastructure/prisma-month-end.reader';
import { PrismaMonthEndStore } from '../../src/modules/reporting/infrastructure/prisma-month-end.store';
import { PrismaOrderNetRevenueStore } from '../../src/modules/reporting/infrastructure/prisma-order-net-revenue-store';
import { PrismaRollupStore } from '../../src/modules/reporting/infrastructure/prisma-rollup-store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { feeChargeOf } from '../support/fee-charge';
import { sellerTaxSourceOf } from '../support/seller-tax-source';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Accounting > Month end (accounting 3.2) on PostgreSQL, for both Market fixtures, as the application
// role: the figures of one month out of reporting's own facts, and the table of the packages with its
// guard. No Market's days are used by another suite.

const NOW = Temporal.Instant.from('2057-12-10T02:00:00Z');
/** 1 November 2057 in both zones, still October in UTC. */
const FIRST = Temporal.Instant.from('2057-10-31T15:30:00Z');
const LAST = Temporal.Instant.from('2057-11-30T13:59:00Z');
const NOV = '2057-11' as MonthEndMonth;
const day = parseMarketDay;
const DAYS = { from: day('2057-11-01'), to: day('2057-11-30') };

describe.each(TEST_MARKETS)('month end in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const zone = {
    zoneOf: (target: MarketContext) =>
      target.marketId === 'AU' ? 'Australia/Brisbane' : 'Asia/Tokyo',
    currencyOf: (target: MarketContext) => (target.marketId === 'AU' ? 'AUD' : 'JPY'),
  };
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  let db: Persistence;
  let sql: Client;
  let store: PrismaMonthEndStore;
  let reader: PrismaMonthEndReader;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaMonthEndStore(db.service);
    reader = new PrismaMonthEndReader(db.service);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  const within = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const done = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!done.ok) throw new Error('unit failed');
    return done.value;
  };

  describe('the figures of the month', () => {
    const recorder = () =>
      new FactRecorder({
        facts: new PrismaFactStore(db.service, () => NOW),
        rollups: new PrismaRollupStore(db.service, () => NOW),
        zone,
      });
    const sell = async (
      paidAt: Temporal.Instant,
      shipping: SellerOrderFact['shipping'],
      platformTax: PlatformTaxFact,
    ) => {
      const order: SellerOrderFact = {
        sellerOrderId: ids.next<'SellerOrder'>(),
        orderId: ids.next<'Order'>(),
        sellerId: ids.next<'Seller'>(),
        currency,
        goods: { amount: 2200n, tax: 200n },
        units: 1,
        shipping,
        platformTax,
        paidAt,
        cancelledAt: null,
        shippedAt: null,
        shippedOnTime: null,
        deliveredAt: null,
        delivery: { method: 'instant', state: null },
        buyerFirst: { order: null, withSeller: null },
      };
      const categories = [{ categoryId: UNKNOWN_CATEGORY, goods: order.goods, units: 1 }];
      await within(() =>
        recorder().recordSellerOrder(market, order, categories, sellerTaxSourceOf(order)),
      );
      return order;
    };

    it('adds up each day of the Market, and says what is not known', async () => {
      const known = { shippingTaxRecorded: true, platformRegistered: true };
      const paid = { amount: 1100n, tax: 100n };
      const order = await sell(FIRST, paid, known);
      await sell(FIRST, { amount: 900n, tax: 0n }, { ...known, shippingTaxRecorded: false });
      await sell(LAST, paid, known);
      // The next month, and the last minute of the one before.
      await sell(Temporal.Instant.from('2057-11-30T15:30:00Z'), paid, known);
      await sell(Temporal.Instant.from('2057-10-31T13:00:00Z'), paid, known);
      const refund: RefundFact = {
        refundId: ids.next<'Refund'>(),
        orderId: order.orderId,
        sellerOrderId: order.sellerOrderId,
        sellerId: order.sellerId,
        currency,
        total: { amount: 1650n, tax: 150n },
        shipping: { amount: 550n, tax: 50n },
        refundedAt: LAST,
      };
      await within(() =>
        recorder().recordRefund(
          market,
          refund,
          [{ categoryId: UNKNOWN_CATEGORY, goods: { amount: 1100n, tax: 100n }, units: 1 }],
          sellerTaxSourceOf(refund),
        ),
      );
      await within(() =>
        new PrismaLedgerFactStore(db.service, () => NOW).putEntries(
          market,
          (
            [
              ['commission', 220n, 2200n],
              ['commission-tax', 22n, 220n],
              ['commission', 30n, 300n],
            ] as const
          ).map(([kind, amount, baseAmount]) => ({
            entryId: ids.next<'LedgerEntry'>(),
            sellerOrderId: order.sellerOrderId,
            sellerId: order.sellerId,
            kind,
            currency,
            amount,
            baseAmount,
            occurredAt: FIRST,
            marketDay: marketDayOf(FIRST, zone.zoneOf(market)),
          })),
        ),
      );
      const invoice = (issuedOn: string, tax: bigint | null) => ({
        source: {
          invoiceId: ids.next<'CourierInvoice'>(),
          fleet: 'zoom2u',
          issuedOn: day(issuedOn),
          unplaced: { charges: 0, amount: money(0n, currency) },
          billed: {
            amount: money(500n, currency),
            tax: tax === null ? null : money(tax, currency),
          },
        },
        readAt: NOW,
      });
      await within(() =>
        new PrismaCourierInvoiceStore(db.service, () => NOW).put(market, [
          invoice('2057-11-30', 50n),
          invoice('2057-11-01', null),
          invoice('2057-12-01', 50n),
        ]),
      );
      const orders = new OrderNetRevenueRecorder({
        store: new PrismaOrderNetRevenueStore(db.service, () => NOW),
        zone,
      });
      const fees = (state: 'read' | 'waiting', orderId: Id<'Order'>) => ({
        goods: {
          value: {
            ...{ orderId, currency, paidAt: FIRST, refunds: [], refundSales: [] },
            ledgerCommission: 0n,
            sellerOrders: [
              {
                sellerOrderId: ids.next<'SellerOrder'>(),
                ...{ ledgerState: 'recorded' as const, courier: false },
                lines: [
                  {
                    orderLineId: ids.next<'OrderLine'>(),
                    goods: { amount: 1100n, tax: 100n },
                    ...{ taxInclusive: true, platformDiscount: 0n },
                  },
                ],
              },
            ],
          },
          readAt: NOW,
        },
        cashback: { value: [], readAt: NOW },
        fees: {
          value: {
            state,
            charges:
              state === 'waiting'
                ? []
                : [
                    feeChargeOf(174n, currency, { tax: 16n, chargedAt: FIRST }),
                    feeChargeOf(60n, 'USD', { chargedAt: FIRST }),
                  ],
          },
          readAt: NOW,
        },
        disputes: { value: { disputes: [], ledger: [] }, readAt: NOW },
      });
      await within(() => orders.record(market, [fees('read', ids.next<'Order'>())]));
      await within(() => orders.record(market, [fees('waiting', ids.next<'Order'>())]));

      const books = (await within(() => reader.books(market, DAYS)))!;
      expect(books.sales).toEqual([
        {
          ...{ day: '2057-11-01', currency, storeOrders: 2, goods: 4400n, goodsTax: 400n },
          ...{ delivery: 2000n, deliveryTax: 100n, deliveryTaxNotKnown: 1 },
        },
        {
          ...{ day: '2057-11-30', currency, storeOrders: 1, goods: 2200n, goodsTax: 200n },
          ...{ delivery: 1100n, deliveryTax: 100n, deliveryTaxNotKnown: 0 },
        },
      ]);
      expect(books.refunds).toEqual([
        {
          ...{ day: '2057-11-30', currency, refunds: 1, amount: 1650n, tax: 150n },
          ...{ delivery: 550n, deliveryTax: 50n },
        },
      ]);
      expect(books.commission).toEqual([
        { day: '2057-11-01', kind: 'commission', currency, entries: 2, amount: 250n },
        { day: '2057-11-01', kind: 'commission-tax', currency, entries: 1, amount: 22n },
      ]);
      const fee = { day: '2057-11-01', kind: 'payment-processing', fees: 1 };
      expect(books.fees).toHaveLength(2);
      expect(books.fees).toEqual(
        expect.arrayContaining([
          { ...fee, currency, amount: 174n, tax: 16n, withoutTax: 0 },
          { ...fee, currency: 'USD', amount: 60n, tax: 0n, withoutTax: 1 },
        ]),
      );
      expect(books.invoices.map((row) => [row.day, row.billed, row.tax])).toEqual([
        ['2057-11-01', 500n, null],
        ['2057-11-30', 500n, 50n],
      ]);
      expect(books.ordersWithUnknownFees).toBe(1);
      const first = await within(() => reader.firstSaleDay(market));
      expect(first !== null && first <= '2057-10-31').toBe(true);
      const theirs = (await within(() => reader.books(other, DAYS), other))!;
      expect(theirs.sales.some((row) => row.currency === currency)).toBe(false);
    });
  });

  describe('the packages', () => {
    const figures: MonthEndFigures = {
      lines: [
        { line: 'sales.goods', unit: 'money', currency, value: 9_007_199_254_740_993n },
        { line: 'courier-invoices.tax', unit: 'money', currency, value: null },
      ],
      parts: { sales: 'a' } as never,
      digest: 'd'.repeat(64),
      incomplete: true,
    };
    const ask = (month = NOV, requestedBy: Id<'Account'> | null = null) =>
      within(() =>
        store.request(market, {
          ...{ id: ids.next<'MonthEndPackage'>(), month, requestedBy, requestedAt: NOW },
        }),
      );
    const take = (now = NOW) =>
      within(() => store.take(market, now, now.subtract({ minutes: 15 })));
    const file = (month: string) => ({
      objectKey: `reporting/month-end/${market.marketId}/${month}/${ids.next()}`,
      bytes: 10,
      sha256: createHash('sha256').update('x').digest('hex'),
    });
    const code_ = (promise: Promise<unknown>) =>
      promise.then(
        () => 'allowed',
        (error: { code?: string }) => error.code,
      );

    it('has one waiting request a month, one worker for it, and one end', async () => {
      const asked = await Promise.all([ask(), ask(NOV, ids.next<'Account'>())]);
      expect(asked.map(({ created }) => created).sort()).toEqual([false, true]);
      expect(asked[0].id).toBe(asked[1].id);
      const taken = (await Promise.all([take(), take()])).filter((one) => one !== null);
      expect(taken).toHaveLength(1);
      const [first] = taken;
      expect(first).toMatchObject({ month: NOV, takes: 1 });
      expect(await take()).toBeNull();
      const later = NOW.add({ minutes: 16 });
      const second = (await take(later))!;
      expect(second.takes).toBe(2);
      const outcome = { state: 'ready', version: 1, figures, file: file(NOV) } as const;
      const finish = (one: typeof second) =>
        within(() => store.finish(market, one, outcome, later));
      expect(await finish(first!)).toBe(false);
      expect(await finish(second)).toBe(true);
      expect(await finish(second)).toBe(false);
      const row = await within(() => store.version(market, NOV, 1));
      expect(row).toMatchObject({ state: 'ready', version: 1, file: outcome.file });
      expect(row!.figures).toEqual(figures);
      // The other Market may have a version of its own by now, never this one.
      const theirs = await within(() => store.version(other, NOV, 1), other);
      expect(theirs?.id).not.toBe(second.id);
      expect(await within(() => store.ofMonths(market, NOV, NOV))).toHaveLength(1);
      const keys = [outcome.file.objectKey, `${outcome.file.objectKey}x`];
      expect(await within(() => store.unknownKeys(market, keys))).toEqual([keys[1]]);
    });

    it('ends without a file as unchanged or failed', async () => {
      for (const outcome of [
        { state: 'unchanged' },
        { state: 'failed', failure: 'not-tied' },
      ] as const) {
        await ask();
        const taken = (await take())!;
        expect(await within(() => store.finish(market, taken, outcome, NOW))).toBe(true);
        const rows = await within(() => store.ofMonths(market, NOV, NOV));
        expect(rows.filter(({ state }) => state === outcome.state)).toHaveLength(1);
      }
    });

    it('lets nobody change or delete a version, and its file go only after five years', async () => {
      const month = '2057-09' as MonthEndMonth;
      await ask(month);
      const outcome = { state: 'ready', version: 1, figures, file: file(month) } as const;
      const taken = (await take())!;
      await within(() => store.finish(market, taken, outcome, NOW));
      const where = `WHERE id = '${taken.id}'`;
      const table = 'reporting.month_end_packages';
      expect(await code_(sql.query(`UPDATE ${table} SET bytes = 11 ${where}`))).toBe('23001');
      expect(await code_(sql.query(`UPDATE ${table} SET state = 'waiting' ${where}`))).toBe(
        '23001',
      );
      expect(await code_(sql.query(`UPDATE ${table} SET month = now() ${where}`))).toBe('42501');
      expect(await code_(sql.query(`DELETE FROM ${table} ${where}`))).toBe('42501');
      expect(await code_(sql.query(`TRUNCATE ${table}`))).toBe('42501');

      const years = (n: number) => NOW.toZonedDateTimeISO('UTC').add({ years: n }).toInstant();
      const old = (edge: Temporal.Instant) =>
        within(() => store.filesBefore(market, edge, 10)).then((rows) =>
          rows.map(({ id }) => id).includes(taken.id),
        );
      expect(await old(NOW)).toBe(false);
      expect(await old(NOW.add({ minutes: 1 }))).toBe(true);
      const purge = (at: Temporal.Instant) => within(() => store.markPurged(market, taken.id, at));
      await expect(purge(years(5).subtract({ milliseconds: 1 }))).rejects.toThrow();
      await purge(years(5));
      expect(await old(years(6))).toBe(false);
      expect((await within(() => store.version(market, month, 1)))!.purgedAt).toEqual(years(5));
      await purge(years(6));
      expect((await within(() => store.version(market, month, 1)))!.purgedAt).toEqual(years(5));
    });
  });
});
