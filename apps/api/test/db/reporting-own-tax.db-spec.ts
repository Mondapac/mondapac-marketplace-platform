import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Money } from '@mondapac/shared-kernel';
import { money } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import {
  backfillHistory,
  type BackfillDependencies,
} from '../../src/modules/reporting/application/backfill-history';
import { FactRecorder } from '../../src/modules/reporting/application/fact-recorder';
import { OrderNetRevenueRecorder } from '../../src/modules/reporting/application/order-net-revenue-recorder';
import { ReportingFactConflict } from '../../src/modules/reporting/application/ports/fact-store';
import type { MarketDays } from '../../src/modules/reporting/application/ports/own-tax-reader';
import type { ReportSources } from '../../src/modules/reporting/application/ports/report-sources';
import {
  marketDayOf,
  UNKNOWN_CATEGORY,
  type PlatformTaxFact,
  type RefundFact,
  type SellerOrderFact,
} from '../../src/modules/reporting/domain/facts';
import type { LedgerFactKind } from '../../src/modules/reporting/domain/ledger';
import type { FeeCharge, OrderFees } from '../../src/modules/reporting/domain/order-net-revenue';
import { PrismaBackfillProgressStore } from '../../src/modules/reporting/infrastructure/prisma-backfill-progress-store';
import { PrismaCourierInvoiceStore } from '../../src/modules/reporting/infrastructure/prisma-courier-invoice-store';
import { PrismaFactStore } from '../../src/modules/reporting/infrastructure/prisma-fact-store';
import { PrismaLedgerFactStore } from '../../src/modules/reporting/infrastructure/prisma-ledger-fact-store';
import { PrismaOrderNetRevenueStore } from '../../src/modules/reporting/infrastructure/prisma-order-net-revenue-store';
import { PrismaOwnTaxReader } from '../../src/modules/reporting/infrastructure/prisma-own-tax-reader';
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

// What Analytics > Tax reads of Mondapac's own tax (tax section, PR 2.2) on PostgreSQL, for both
// Market fixtures, as the application role: the commission and the deliveries by registration and by
// whether their tax is on record, the courier invoices and Stripe's fees, each on its own day. A tax
// that nobody recorded is never read as 0. No Market's days are used by another suite.

const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const NOW = Temporal.Instant.from('2047-08-10T02:00:00Z');
/** 1 July 2047 in both zones, still 30 June in UTC. */
const FIRST = Temporal.Instant.from('2047-06-30T15:30:00Z');
const july = { from: '2047-07-01', to: '2047-07-31' } as MarketDays;

describe.each(TEST_MARKETS)("Mondapac's own tax in market %s (database)", (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCIES[code] as string;
  const minor = (amount: bigint): Money => money(amount, currency);
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  const zone = {
    zoneOf: (target: MarketContext) => ZONES[target.marketId] as string,
    currencyOf: (target: MarketContext) => CURRENCIES[target.marketId] as string,
  };
  let db: Persistence;
  let facts: PrismaFactStore;
  let recorder: FactRecorder;
  let orders: OrderNetRevenueRecorder;
  let reader: PrismaOwnTaxReader;

  beforeAll(() => {
    db = createPersistence();
    const now = () => NOW;
    facts = new PrismaFactStore(db.service, now);
    recorder = new FactRecorder({ facts, rollups: new PrismaRollupStore(db.service, now), zone });
    orders = new OrderNetRevenueRecorder({
      store: new PrismaOrderNetRevenueStore(db.service, now),
      zone,
    });
    reader = new PrismaOwnTaxReader(db.service);
  });
  afterAll(() => db.close());

  const within = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const done = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!done.ok) throw new Error('unit failed');
    return done.value;
  };

  const saleOf = (
    shipping: SellerOrderFact['shipping'],
    platformTax: PlatformTaxFact,
    paidAt = FIRST,
  ): SellerOrderFact => ({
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
  });
  const goodsOf = (goods: SellerOrderFact['goods']) => [
    { categoryId: UNKNOWN_CATEGORY, goods, units: 1 },
  ];
  const sell = async (...args: Parameters<typeof saleOf>) => {
    const order = saleOf(...args);
    await within(() =>
      recorder.recordSellerOrder(market, order, goodsOf(order.goods), sellerTaxSourceOf(order)),
    );
    return order;
  };
  const refundDelivery = (order: SellerOrderFact, shipping: RefundFact['shipping'], at = FIRST) => {
    const refund: RefundFact = {
      refundId: ids.next<'Refund'>(),
      orderId: order.orderId,
      sellerOrderId: order.sellerOrderId,
      sellerId: order.sellerId,
      currency,
      total: shipping,
      shipping,
      refundedAt: at,
    };
    return within(() => recorder.recordRefund(market, refund, [], sellerTaxSourceOf(refund)));
  };
  const post = (
    sellerOrderId: Id<'SellerOrder'>,
    rows: readonly (readonly [LedgerFactKind, bigint, bigint])[],
    occurredAt = FIRST,
  ) =>
    within(() =>
      new PrismaLedgerFactStore(db.service, () => NOW).putEntries(
        market,
        rows.map(([kind, amount, baseAmount]) => ({
          entryId: ids.next<'LedgerEntry'>(),
          sellerOrderId,
          sellerId: ids.next<'Seller'>(),
          kind,
          currency,
          amount,
          baseAmount,
          occurredAt,
          marketDay: marketDayOf(occurredAt, zone.zoneOf(market)),
        })),
      ),
    );
  const supplies = (period = july, target = market) =>
    within(() => reader.supplies(target, zone.currencyOf(target), period), target);

  it('adds up what Mondapac supplied by registration and by whether the tax is on record', async () => {
    const elsewhere = await supplies(july, other);
    const paid = { amount: 1100n, tax: 100n };
    const registered = await sell(paid, { shippingTaxRecorded: true, platformRegistered: true });
    const before = await sell(paid, { shippingTaxRecorded: true, platformRegistered: false });
    // Placed before the delivery's tax was kept: 0 stands for "nobody knows".
    const unknown = await sell(
      { amount: 900n, tax: 0n },
      { shippingTaxRecorded: false, platformRegistered: null },
    );
    // A real 0 on record, and a delivery that cost nothing, which is no supply.
    await sell({ amount: 700n, tax: 0n }, { shippingTaxRecorded: true, platformRegistered: null });
    await sell({ amount: 0n, tax: 0n }, { shippingTaxRecorded: true, platformRegistered: null });

    // Two commissions of one seller order, each with its tax, one so small that its tax is 0.
    await post(registered.sellerOrderId, [
      ['commission', 1000n, 8000n],
      ['commission-tax', 100n, 1000n],
      ['commission', 4n, 40n],
      ['commission-tax', 0n, 4n],
    ]);
    await post(before.sellerOrderId, [['commission', 500n, 4000n]]);
    // Registered, but the tax was never posted; and an order the sales facts do not hold.
    const late = await sell(paid, { shippingTaxRecorded: true, platformRegistered: true });
    await post(late.sellerOrderId, [['commission', 300n, 3000n]]);
    await post(ids.next<'SellerOrder'>(), [['commission', 70n, 700n]]);
    await post(unknown.sellerOrderId, [['commission', 0n, 10n]]);

    // Refunds are on their own day: here in the same month, and one in August.
    await refundDelivery(registered, { amount: 550n, tax: 50n });
    await post(registered.sellerOrderId, [
      ['refund-commission', 200n, 1600n],
      ['refund-commission-tax', 20n, 200n],
      ['cashback-seller', 9n, null as never],
    ]);
    const august = Temporal.Instant.from('2047-07-31T15:30:00Z');
    await refundDelivery(before, paid, august);
    await post(before.sellerOrderId, [['refund-commission', 500n, 4000n]], august);

    const group = (
      supply: string,
      status: string,
      taxRecorded: boolean,
      items: number,
      net: bigint,
      tax: bigint,
    ) => ({ supply, status, taxRecorded, items, net, tax });
    expect(await supplies()).toEqual([
      group('commission', 'not-registered', false, 1, 500n, 0n),
      group('commission', 'registered', false, 1, 300n, 0n),
      group('commission', 'registered', true, 1, 1004n, 100n),
      group('commission', 'unknown', false, 1, 70n, 0n),
      group('commission-refund', 'registered', true, 1, 200n, 20n),
      group('delivery', 'not-registered', true, 1, 1000n, 100n),
      group('delivery', 'registered', true, 2, 2000n, 200n),
      group('delivery', 'unknown', false, 1, 900n, 0n),
      group('delivery', 'unknown', true, 1, 700n, 0n),
      group('delivery-refund', 'registered', true, 1, 500n, 50n),
    ]);
    expect(await supplies({ from: '2047-08-01', to: '2047-08-01' } as MarketDays)).toEqual([
      group('commission-refund', 'not-registered', false, 1, 500n, 0n),
      group('delivery-refund', 'not-registered', true, 1, 1000n, 100n),
    ]);
    expect(await supplies({ from: '2047-06-30', to: '2047-06-30' } as MarketDays)).toEqual([]);
    expect(await supplies(july, other)).toEqual(elsewhere);
  });

  it('adds up the costs on the days asked for, apart by currency, and never guesses a tax', async () => {
    const [day, before] = ['2048-02-10', '2048-02-01'];
    const invoice = (issuedOn: string, amount: bigint, tax: bigint | null) => ({
      source: {
        invoiceId: ids.next<'CourierInvoice'>(),
        fleet: 'zoom2u',
        issuedOn: issuedOn as never,
        unplaced: { charges: 0, amount: minor(0n) },
        billed: { amount: minor(amount), tax: tax === null ? null : minor(tax) },
      },
      readAt: NOW,
    });
    await within(() =>
      new PrismaCourierInvoiceStore(db.service, () => NOW).put(market, [
        invoice(day, 11_000n, 1000n),
        invoice(day, -1100n, -100n),
        invoice(day, 500n, null),
        // A courier that charges no tax said so.
        invoice(day, 300n, 0n),
        invoice(before, 99_999n, 9_999n),
      ]),
    );
    const chargedAt = Temporal.Instant.from('2048-02-10T01:00:00Z');
    const early = Temporal.Instant.from('2048-02-01T01:00:00Z');
    // Before every order of the other specs, which share the database: the count below reads them all.
    const paidAt = Temporal.Instant.from('1975-02-01T01:00:00Z');
    const orderId = ids.next<'Order'>();
    const record = (state: OrderFees['state'], charges: readonly FeeCharge[], of = orderId) =>
      within(() =>
        orders.record(market, [
          {
            goods: {
              value: {
                orderId: of,
                currency,
                paidAt,
                sellerOrders: [
                  {
                    sellerOrderId: ids.next<'SellerOrder'>(),
                    ledgerState: 'recorded',
                    courier: false,
                    lines: [
                      {
                        orderLineId: ids.next<'OrderLine'>(),
                        goods: { amount: 1100n, tax: 100n },
                        taxInclusive: true,
                        platformDiscount: 0n,
                      },
                    ],
                  },
                ],
                refunds: [],
                refundSales: [],
                ledgerCommission: 0n,
              },
              readAt: NOW,
            },
            cashback: { value: [], readAt: NOW },
            fees: { value: { state, charges }, readAt: NOW },
            disputes: { value: { disputes: [], ledger: [] }, readAt: NOW },
          },
        ]),
      );
    const card = feeChargeOf(174n, currency, { tax: 16n, chargedAt });
    const dispute = feeChargeOf(2500n, currency, { kind: 'dispute', chargedAt });
    const abroad = feeChargeOf(90n, 'EUR', { tax: 8n, chargedAt });
    const old = feeChargeOf(60n, currency, { tax: 5n, chargedAt: early });
    await record('read', [card, old]);
    // Read again with more: the ones already copied stay as they are.
    await record('read', [card, old, dispute, abroad]);
    await record('waiting', [], ids.next<'Order'>());

    const span = (from: string, to: string) => ({ from, to }) as MarketDays;
    const costs = (...days: MarketDays[]) => within(() => reader.costs(market, days));
    const none = { documents: 0, amount: 0n };
    const later = await costs(span('2048-02-02', '2048-02-29'));
    expect(later).toHaveLength(4);
    expect(later).toEqual(
      expect.arrayContaining([
        {
          cost: 'courier-invoice',
          currency,
          documents: 4,
          amount: 10_700n,
          tax: 900n,
          withoutTax: { documents: 1, amount: 500n },
        },
        {
          cost: 'dispute',
          currency,
          documents: 1,
          amount: 2500n,
          tax: 0n,
          withoutTax: { documents: 1, amount: 2500n },
        },
        {
          cost: 'payment-processing',
          currency,
          documents: 1,
          amount: 174n,
          tax: 16n,
          withoutTax: none,
        },
        {
          cost: 'payment-processing',
          currency: 'EUR',
          documents: 1,
          amount: 90n,
          tax: 8n,
          withoutTax: none,
        },
      ]),
    );
    const both = await costs(span('2048-02-01', '2048-02-01'), span('2048-02-10', '2048-02-10'));
    expect(
      both.find((row) => row.cost === 'payment-processing' && row.currency === currency),
    ).toEqual(expect.objectContaining({ documents: 2, tax: 21n }));
    expect(await costs()).toEqual([]);
    // The order whose fees are not read yet can hold a cost of any later day, a dispute's for one. The
    // one with a fee in another currency has all of its fees above.
    const unknownFees = (until: string) =>
      within(() => reader.ordersWithUnknownFees(market, until as MarketDays['to']));
    expect(await unknownFees('1975-01-31')).toBe(0);
    expect(await unknownFees('1975-02-01')).toBe(1);
    expect(await unknownFees('1975-06-30')).toBe(1);

    // A fee never changes: another tax under the same id is a bug upstream.
    await expect(record('read', [{ ...card, tax: 17n }])).rejects.toThrow(ReportingFactConflict);
  });

  it('fills the own tax of the sales recorded before the columns, and keeps unknown as unknown', async () => {
    const paidAt = Temporal.Instant.from('2049-03-01T01:00:00Z');
    const known = await sell(
      { amount: 1100n, tax: 100n },
      { shippingTaxRecorded: true, platformRegistered: false },
      paidAt,
    );
    const unknown = await sell(
      { amount: 900n, tax: 0n },
      { shippingTaxRecorded: false, platformRegistered: null },
      paidAt,
    );
    const held = [known, unknown];
    const where = {
      marketId: market.marketId,
      sellerOrderId: { in: held.map((order) => order.sellerOrderId as string) },
    };
    await within(() =>
      db.service.tx(market).reportingSellerOrder.updateMany({
        where,
        data: { shippingTaxRecorded: null, platformStatus: null },
      }),
    );
    // Not read yet is not 0 either: the delivery counts as one without a tax on record.
    const march = { from: '2049-03-01', to: '2049-03-01' } as MarketDays;
    expect((await supplies(march)).every((row) => !row.taxRecorded)).toBe(true);

    const asked: string[] = [];
    const sources: ReportSources = {
      sellerOrders: (_context, refs) => {
        asked.push(...refs.map((ref) => ref.sellerOrderId as string));
        return Promise.resolve(
          ok(
            held
              .filter((order) => refs.some((ref) => ref.sellerOrderId === order.sellerOrderId))
              .map((order) => ({
                order,
                goods: goodsOf(order.goods),
                tax: sellerTaxSourceOf(order),
              })),
          ),
        );
      },
      refunds: () => Promise.resolve(ok([])),
      changedSellerOrders: () => Promise.resolve(ok({ items: [], next: null })),
      succeededRefunds: () => Promise.resolve(ok({ items: [], next: null })),
    };
    const deps: BackfillDependencies = {
      unitOfWork: db.unitOfWork,
      sources,
      recorder,
      clock: new FixedClock(NOW),
      facts,
      progress: new PrismaBackfillProgressStore(db.service, () => NOW),
    };
    const run = () => backfillHistory(deps, testCallContext(market, 'system'));
    expect(await run()).toMatchObject({ value: { failedFacts: 0, finished: true } });
    expect(asked).toEqual(expect.arrayContaining(held.map((order) => order.sellerOrderId)));
    const rows = await within(() =>
      db.service.tx(market).reportingSellerOrder.findMany({ where, orderBy: { paidAt: 'asc' } }),
    );
    expect(rows.find((row) => row.sellerOrderId === known.sellerOrderId)).toMatchObject({
      shippingTaxRecorded: true,
      platformStatus: 'not-registered',
    });
    expect(rows.find((row) => row.sellerOrderId === unknown.sellerOrderId)).toMatchObject({
      shippingTaxRecorded: false,
      platformStatus: 'unknown',
    });
  });

  it('is refused by the database when it cannot be right, and a fee cannot be changed', async () => {
    const order = await sell(
      { amount: 1100n, tax: 100n },
      { shippingTaxRecorded: true, platformRegistered: true },
      Temporal.Instant.from('2049-04-01T01:00:00Z'),
    );
    const where = { marketId: market.marketId, sellerOrderId: order.sellerOrderId as string };
    for (const data of [
      { shippingTaxRecorded: false },
      { platformStatus: null },
      { platformStatus: 'maybe' },
    ]) {
      await expect(
        within(() => db.service.tx(market).reportingSellerOrder.updateMany({ where, data })),
      ).rejects.toThrow();
    }
    await expect(
      within(() =>
        db.service.tx(market).reportingFeeCharge.updateMany({
          where: { marketId: market.marketId },
          data: { taxAmount: 1n },
        }),
      ),
    ).rejects.toThrow();
  });
});
