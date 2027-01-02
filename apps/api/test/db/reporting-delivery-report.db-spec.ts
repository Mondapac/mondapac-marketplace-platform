import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import type { DeliveryReportDependencies } from '../../src/modules/reporting/application/delivery-report-flow';
import type { DeliveryReportLabels } from '../../src/modules/reporting/application/ports/delivery-report-labels';
import type { DeliveryScope } from '../../src/modules/reporting/application/ports/delivery-report-reader';
import { ViewDeliveryReport } from '../../src/modules/reporting/application/use-cases/view-delivery-report.use-case';
import { ViewMarketplaceDeliveryResult } from '../../src/modules/reporting/application/use-cases/view-marketplace-delivery-result.use-case';
import { ViewMarketplaceDeliveryCosts } from '../../src/modules/reporting/application/use-cases/view-marketplace-delivery-costs.use-case';
import {
  deliveryCostOf,
  type DeliveryCostSource,
} from '../../src/modules/reporting/domain/delivery-cost';
import { marketDayOf } from '../../src/modules/reporting/domain/facts';
import { PrismaBackfillProgressStore } from '../../src/modules/reporting/infrastructure/prisma-backfill-progress-store';
import { PrismaCourierInvoiceStore } from '../../src/modules/reporting/infrastructure/prisma-courier-invoice-store';
import { PrismaDeliveryCostStore } from '../../src/modules/reporting/infrastructure/prisma-delivery-cost-store';
import { PrismaDeliveryReportReader } from '../../src/modules/reporting/infrastructure/prisma-delivery-report-reader';
import { deliveryReportBody } from '../../src/modules/reporting/presentation/delivery-report.dto';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The delivery cost report on PostgreSQL (delivery cost report, PR 1.4), for both Market fixtures,
// as the application role: rows written by the store the event worker uses, read back through the
// report's own use cases. Every breakdown adds up to the totals, the bridge to the result, and
// nothing of another Market, currency or day is in them.

const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
// Years of its own, and one for each Market: the database is shared with the other specs, and the
// run of one Market writes a row of the other that must not reach that Market's own report.
const YEARS: Record<string, number> = { AU: 2034, ZZ: 2036 };

describe.each(TEST_MARKETS)('the delivery cost report in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCIES[code] as string;
  const year = YEARS[code] as number;
  const NOW = Temporal.Instant.from(`${year}-05-10T02:00:00Z`);
  const RANGE = { from: `${year}-05-01`, to: `${year}-05-03` };
  const clock = new FixedClock(NOW);
  const ids = new UuidV7IdGenerator(clock);
  const zone = {
    zoneOf: (target: MarketContext) => ZONES[target.marketId] as string,
    currencyOf: (target: MarketContext) => CURRENCIES[target.marketId] as string,
  };
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
  );
  const at = (day: string, time = '12:00') =>
    Temporal.PlainDateTime.from(`${day}T${time}`).toZonedDateTime(zone.zoneOf(market)).toInstant();
  const stores = Array.from({ length: 12 }, () => ids.next<'Seller'>());
  const store = (n: number) => stores[n] as Id<'Seller'>;
  let db: Persistence;
  let deps: DeliveryReportDependencies;
  let costs: PrismaDeliveryCostStore;

  const put = async (over: Partial<DeliveryCostSource>, target: MarketContext = market) => {
    const source: DeliveryCostSource = {
      sellerOrderId: ids.next<'SellerOrder'>(),
      orderId: ids.next<'Order'>(),
      sellerId: store(0),
      currency: zone.currencyOf(target),
      paidAt: at(`${year}-05-01`),
      deliveryMethod: 'instant',
      deliveryState: 'QLD',
      stage: 'delivered',
      closed: false,
      courierBooked: true,
      attention: null,
      quote: { fleet: 'uber_direct', amount: 1000n, margin: 200n },
      price: 1200n,
      discount: 0n,
      freeDeliveryReason: null,
      refunded: 0n,
      booking: { fleet: 'uber_direct', progress: 'delivered' },
      fallback: null,
      fees: null,
      invoiced: null,
      charged: null,
      creditedByMistake: null,
      ...over,
    };
    const done = await db.unitOfWork.run(target, async () => {
      await costs.put(target, [
        {
          source,
          cost: deliveryCostOf(source),
          paidDay: marketDayOf(source.paidAt, zone.zoneOf(target)),
          readAt: NOW,
        },
      ]);
      return ok(null);
    });
    if (!done.ok) throw new Error('unit failed');
    return source;
  };
  const minor = (amount: bigint) => money(amount, currency);
  const asked: { stores: readonly string[]; references: readonly string[] } = {
    stores: [],
    references: [],
  };
  const labels: DeliveryReportLabels = {
    storeNames: (_context, sellerIds) => {
      Object.assign(asked, { stores: sellerIds });
      return Promise.resolve(new Map([[store(0), 'Saffron House']]));
    },
    orderReferences: (_context, sellerOrderIds) => {
      Object.assign(asked, { references: sellerOrderIds });
      return Promise.resolve(new Map(sellerOrderIds.map((id) => [id, `MP-${id.slice(-4)}`])));
    },
  };
  const report = async (period: { from: string; to: string } = RANGE) => {
    const read = await new ViewDeliveryReport(openGate(), { ...deps, labels }).execute(admin, {
      period: period as never,
    });
    if (!read.ok) throw new Error(read.error.code);
    return deliveryReportBody(read.value);
  };

  let losses: Record<'changed' | 'free' | 'refunded', DeliveryCostSource>;
  beforeAll(async () => {
    db = createPersistence();
    costs = new PrismaDeliveryCostStore(db.service, () => NOW);
    const reader = new PrismaDeliveryReportReader(db.service);
    deps = { unitOfWork: db.unitOfWork, reader, zone, clock };

    // In the result: 1200 paid, 1000 cost, at the first and the last minute of the range.
    await put({ paidAt: at(`${year}-05-01`, '00:00') });
    await put({ paidAt: at(`${year}-05-03`, '23:59'), deliveryState: null, sellerId: store(1) });
    losses = {
      changed: await put({
        discount: 1200n,
        freeDeliveryReason: 'threshold',
        fallback: { fleet: 'zoom2u', price: minor(2680n) },
        booking: { fleet: 'zoom2u', progress: 'delivered' },
        deliveryState: 'VIC',
      }),
      free: await put({
        discount: 1200n,
        freeDeliveryReason: 'offer',
        deliveryMethod: 'scheduled',
        paidAt: at(`${year}-05-02`),
      }),
      refunded: await put({ refunded: 1200n, fees: minor(50n), sellerId: store(1) }),
    };
    // An old order whose discount has no reason and whose store got the delivery money by mistake.
    await put({ discount: 100n, creditedByMistake: minor(60n), paidAt: at(`${year}-05-02`) });
    // The courier was booked and cancelled with the order: only its fee is left to pay.
    await put({
      stage: 'cancelled',
      closed: true,
      refunded: 1200n,
      booking: { fleet: 'uber_direct', progress: 'cancelled' },
      fees: minor(30n),
    });
    // Not in the result: each counted by why.
    const open = { booking: null, courierBooked: false, stage: 'ready' } as const;
    await put(open);
    await put({ ...open, sellerId: store(2) });
    await put({ fallback: { fleet: 'zoom2u', price: null } });
    await put({ quote: null });
    await put({ ...open, stage: 'cancelled', closed: true, refunded: 1200n });
    // The range before: two deliveries, one of them free.
    await put({ paidAt: at(`${year}-04-30`, '23:59') });
    await put({ paidAt: at(`${year}-04-28`), discount: 1200n, freeDeliveryReason: 'both' });
    // Never read: the day after, another currency, and the other Market.
    await put({ paidAt: at(`${year}-05-04`, '00:00'), price: 99_000n });
    await put({ currency: 'EUR', price: 99_000n });
    await put({ price: 99_000n }, other);
  });
  afterAll(() => db.close());

  it('adds the period up, against the days before it', async () => {
    const body = await report();
    expect(body).toMatchObject({
      currency,
      period: { id: 'custom', previous: { from: `${year}-04-28`, to: `${year}-04-30` }, days: 3 },
      totals: {
        deliveries: 7,
        price: '8400',
        freeDelivery: '2500',
        freeDeliveries: 3,
        refunded: '2400',
        buyersPaid: '3500',
        courierPrice: '7680',
        fees: '80',
        courierCost: '7760',
        creditedByMistake: '60',
        result: '-4320',
        resultWithoutFreeDelivery: '-1820',
        averageCost: '1109',
      },
      previous: { deliveries: 2, buyersPaid: '1200', courierCost: '2000', result: '-800' },
      changes: { courierCost: { value: 28_800, direction: 'up', state: 'ok' } },
      notInResult: { waiting: 2, unknown: 1, notRecorded: 1, notCounted: 1 },
    });
  });

  it('explains the result exactly, a cancelled courier apart from a changed one', async () => {
    const { bridge, totals } = await report();
    expect(bridge).toEqual([
      { row: 'margin', amount: '1400' },
      { row: 'free-delivery', amount: '-2500' },
      { row: 'refunded', amount: '-2400' },
      { row: 'courier-changed', amount: '-1680' },
      { row: 'courier-cancelled', amount: '1000' },
      { row: 'courier-fees', amount: '-80' },
      { row: 'credited-to-stores', amount: '-60' },
    ]);
    expect(bridge.reduce((sum, row) => sum + BigInt(row.amount), 0n).toString()).toBe(
      totals.result,
    );
  });

  it('puts each delivery on its Market day, and every breakdown adds up to the totals', async () => {
    const { daily, breakdowns, totals } = await report();
    expect(daily.map((row) => [row.day, row.deliveries])).toEqual([
      [`${year}-05-01`, 4],
      [`${year}-05-02`, 2],
      [`${year}-05-03`, 1],
    ]);
    expect(breakdowns.courier.map((row) => [row.key, row.deliveries, row.courierCost])).toEqual([
      ['uber_direct', 6, '5080'],
      ['zoom2u', 1, '2680'],
    ]);
    expect(breakdowns.state.map((row) => [row.key, row.deliveries])).toEqual([
      ['QLD', 5],
      ['VIC', 1],
      [null, 1],
    ]);
    expect(breakdowns.method.map((row) => [row.key, row.deliveries])).toEqual([
      ['instant', 6],
      ['scheduled', 1],
    ]);
    // The store with only a waiting delivery is not a row.
    expect(breakdowns.stores.map((row) => [row.sellerId, row.storeName, row.deliveries])).toEqual([
      [store(0), 'Saffron House', 5],
      [store(1), null, 2],
    ]);
    expect(breakdowns.otherStores).toBeNull();
    const sum = (rows: readonly object[], field: string) =>
      rows
        .reduce(
          (total, row) =>
            total + BigInt((row as Record<string, string | number>)[field] as string | number),
          0n,
        )
        .toString();
    for (const field of ['deliveries', 'buyersPaid', 'courierCost', 'result'] as const) {
      for (const rows of [
        daily,
        breakdowns.courier,
        breakdowns.state,
        breakdowns.method,
        breakdowns.stores,
      ]) {
        expect([field, sum(rows, field)]).toEqual([field, String(totals[field])]);
      }
    }
  });

  it('lists free delivery by reason and the losses with what caused them', async () => {
    const { freeDelivery, biggestLosses } = await report();
    expect(freeDelivery).toEqual([
      { reason: 'threshold', deliveries: 1, amount: '1200' },
      { reason: 'offer', deliveries: 1, amount: '1200' },
      { reason: 'not-recorded', deliveries: 1, amount: '100' },
    ]);
    expect(
      biggestLosses.map((row) => [row.sellerOrderId, row.result, row.reasons, row.storeName]),
    ).toEqual([
      [
        losses.changed.sellerOrderId,
        '-2680',
        ['courier-changed', 'free-delivery'],
        'Saffron House',
      ],
      [losses.refunded.sellerOrderId, '-1050', ['refunded', 'courier-fees'], null],
      [losses.free.sellerOrderId, '-1000', ['free-delivery'], 'Saffron House'],
      [expect.any(String), '-30', ['refunded', 'courier-fees'], 'Saffron House'],
    ]);
    expect(biggestLosses[0]).toMatchObject({
      orderId: losses.changed.orderId,
      reference: `MP-${losses.changed.sellerOrderId.slice(-4)}`,
      paidDay: `${year}-05-01`,
      buyerPaid: '0',
      courierCost: '2680',
    });
    // Names are asked once each, and only for the rows shown.
    expect(asked.stores).toEqual([store(0), store(1)]);
    expect(asked.references).toEqual(biggestLosses.map((row) => row.sellerOrderId));
  });

  it('gives the dashboard card the same totals', async () => {
    const card = await new ViewMarketplaceDeliveryCosts(openGate(), deps).execute(admin, {
      period: RANGE as never,
    });
    const full = await new ViewDeliveryReport(openGate(), { ...deps, labels }).execute(admin, {
      period: RANGE as never,
    });
    if (!card.ok || !full.ok) throw new Error('read failed');
    expect(card.value.summary).toEqual(full.value.summary);
    // The dashboard's highlight is the card's result (analytics section, PR 1).
    const one = await new ViewMarketplaceDeliveryResult(openGate(), deps).execute(admin, {
      period: RANGE as never,
    });
    const { tally, previous, history } = card.value.summary;
    expect(one.ok && one.value.highlight).toEqual({
      result: tally.figures.result,
      deliveries: tally.figures.deliveries,
      previousResult: previous.result,
      previousDeliveries: previous.deliveries,
      history,
    });
  });

  it('answers zeros and n/a for a period with no delivery', async () => {
    const body = await report({ from: '2033-01-01', to: '2033-01-02' });
    expect(body).toMatchObject({
      totals: { deliveries: 0, result: '0', averageCost: null },
      changes: { courierCost: { state: 'na' } },
      bridge: [],
      breakdowns: { courier: [], state: [], method: [], stores: [], otherStores: null },
      freeDelivery: [],
      biggestLosses: [],
    });
    expect(body.daily).toHaveLength(2);
  });

  it('tells confirmed costs from estimates, explains the difference and shows what is disputed', async () => {
    const day = `${year + 2}-02-01`;
    const paidAt = at(day);
    const none = { charges: 0, amount: minor(0n) };
    await put({ paidAt });
    // Billed 300 more than the quote, and 100 given back.
    const dearer = await put({
      paidAt,
      invoiced: {
        price: minor(1300n),
        cancelBilled: false,
        other: minor(-100n),
        disputed: { charges: 1, amount: minor(450n) },
      },
    });
    // Cancelled, yet the courier billed the trip.
    await put({
      paidAt,
      stage: 'cancelled',
      closed: true,
      refunded: 1200n,
      booking: { fleet: 'uber_direct', progress: 'cancelled' },
      invoiced: { price: minor(1000n), cancelBilled: false, other: minor(0n), disputed: none },
    });
    // No cost yet, but a charge in dispute.
    await put({
      paidAt,
      booking: { fleet: 'uber_direct', progress: 'cancelled' },
      stage: 'ready',
      invoiced: {
        price: null,
        cancelBilled: false,
        other: minor(0n),
        disputed: { charges: 1, amount: minor(50n) },
      },
    });
    const invoice = (issuedOn: string, charges: number, amount: bigint) => ({
      source: {
        invoiceId: ids.next<'CourierInvoice'>(),
        fleet: 'zoom2u',
        issuedOn: issuedOn as never,
        unplaced: { charges, amount: minor(amount) },
        billed: { amount: minor(amount), tax: null },
      },
      readAt: NOW,
    });
    const invoices = new PrismaCourierInvoiceStore(db.service, () => NOW);
    await db.unitOfWork.run(market, async () => {
      await invoices.put(market, [
        invoice(day, 2, 700n),
        invoice(day, 0, 0n),
        invoice(`${year + 2}-02-02`, 1, 9_000n),
      ]);
      return ok(null);
    });

    const period = { from: day, to: day } as never;
    const later = { ...deps, clock: new FixedClock(at(`${year + 2}-02-03`)) };
    const read = await new ViewDeliveryReport(openGate(), { ...later, labels }).execute(admin, {
      period,
    });
    if (!read.ok) throw new Error(read.error.code);
    const body = deliveryReportBody(read.value);
    expect(body).toMatchObject({
      totals: {
        deliveries: 3,
        confirmedDeliveries: 2,
        estimatedDeliveries: 1,
        courierPrice: '3300',
        otherInvoiceCharges: '-100',
        courierCost: '3200',
        result: '-800',
      },
      notInResult: { waiting: 1 },
      billedNotCounted: { charges: 4, amount: '1200' },
    });
    expect(body.bridge).toEqual([
      { row: 'margin', amount: '600' },
      { row: 'refunded', amount: '-1200' },
      { row: 'courier-cancelled', amount: '1000' },
      { row: 'invoice-difference', amount: '-1200' },
    ]);
    expect(
      body.biggestLosses.find((loss) => loss.sellerOrderId === dearer.sellerOrderId),
    ).toBeUndefined();
    expect(body.biggestLosses.map((loss) => loss.reasons)).toEqual([
      ['refunded', 'invoice-difference'],
    ]);
    const card = await new ViewMarketplaceDeliveryCosts(openGate(), later).execute(admin, {
      period,
    });
    expect(card.ok && card.value.summary).toEqual(read.value.summary);
    // The disputed charges for no known delivery are in the highlight's result too.
    const one = await new ViewMarketplaceDeliveryResult(openGate(), later).execute(admin, {
      period,
    });
    expect(one.ok && one.value.highlight.result).toBe(read.value.summary.tally.figures.result);
  });

  it('reads where the backfill of older deliveries stands', async () => {
    const reader = new PrismaDeliveryReportReader(db.service);
    const progress = new PrismaBackfillProgressStore(db.service, () => NOW);
    let seen: unknown;
    const undone = await db.unitOfWork.run<never, { readonly code: 'undone' }>(market, async () => {
      // Another spec of this database may have started it already. If not, this start is rolled
      // back: that spec counts on starting it itself, on its own clock.
      const { until, finishedAt } = await progress.startOwn(market, 'delivery-costs', NOW);
      seen = [await reader.backfill(market), { until, finished: finishedAt !== null }];
      return err({ code: 'undone' });
    });
    expect(undone.ok).toBe(false);
    const [found, started] = seen as [unknown, unknown];
    expect(found).toEqual(started);
  });

  it('refuses a seller before any read', async () => {
    const seller = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: store(0),
      }),
    );
    const refused = { ok: false, error: { code: 'access.denied' } };
    const input = { period: '7d' as const };
    expect(
      await new ViewDeliveryReport(openGate(), { ...deps, labels }).execute(seller, input),
    ).toEqual(refused);
    expect(await new ViewMarketplaceDeliveryCosts(openGate(), deps).execute(seller, input)).toEqual(
      refused,
    );
    expect(
      await new ViewMarketplaceDeliveryResult(openGate(), deps).execute(seller, input),
    ).toEqual(refused);
  });

  it('groups the stores after the tenth', async () => {
    for (const [n, sellerId] of stores.entries()) {
      await put({
        sellerId,
        paidAt: at(`${year + 1}-01-01`),
        quote: { fleet: 'uber_direct', amount: BigInt(1000 + n), margin: 0n },
      });
    }
    const scope: DeliveryScope = {
      currency,
      range: { from: `${year + 1}-01-01`, to: `${year + 1}-01-01` } as never,
    };
    const read = await db.unitOfWork.run(
      market,
      async () => ok(await deps.reader.byStore(market, scope)),
      { readOnly: true },
    );
    expect(read.ok && read.value).toHaveLength(12);
    const later = new ViewDeliveryReport(openGate(), {
      ...deps,
      labels,
      clock: new FixedClock(at(`${year + 1}-01-02`)),
    });
    const body = await later.execute(admin, { period: scope.range });
    if (!body.ok) throw new Error(body.error.code);
    const { stores: top, otherStores } = deliveryReportBody(body.value).breakdowns;
    expect(top.map((row) => row.sellerId)).toEqual([...stores].reverse().slice(0, 10));
    expect(otherStores).toMatchObject({ stores: 2, deliveries: 2, courierCost: '2001' });
  });
});
