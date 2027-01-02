import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import type { DeliveryCredit } from '../../src/modules/commission-payouts';
import type { DeliveryReportFacts, OrderingReportingFacade } from '../../src/modules/ordering';
import { DeliveryCostRecorder } from '../../src/modules/reporting/application/delivery-cost-recorder';
import {
  backfillInvoiceTax,
  syncCourierInvoices,
  type CourierInvoicesDependencies,
} from '../../src/modules/reporting/application/courier-invoices-sync';
import {
  backfillDeliveryCosts,
  type DeliveryBackfillDependencies,
  type DeliveryCostsRequest,
} from '../../src/modules/reporting/application/delivery-costs-sync';
import { OrderNetRevenueRecorder } from '../../src/modules/reporting/application/order-net-revenue-recorder';
import { ReportingFactConflict } from '../../src/modules/reporting/application/ports/fact-store';
import { BackfillDeliveryCosts } from '../../src/modules/reporting/application/use-cases/backfill-delivery-costs.use-case';
import { ReconcileDeliveryCosts } from '../../src/modules/reporting/application/use-cases/reconcile-delivery-costs.use-case';
import { RecordCourierInvoice } from '../../src/modules/reporting/application/use-cases/record-courier-invoice.use-case';
import { SyncCourierInvoices } from '../../src/modules/reporting/application/use-cases/sync-courier-invoices.use-case';
import { RecordDeliveryCosts } from '../../src/modules/reporting/application/use-cases/record-delivery-costs.use-case';
import { FacadeCourierInvoiceSources } from '../../src/modules/reporting/infrastructure/facade-courier-invoice-sources';
import { FacadeDeliveryCostSources } from '../../src/modules/reporting/infrastructure/facade-delivery-cost-sources';
import { PrismaBackfillProgressStore } from '../../src/modules/reporting/infrastructure/prisma-backfill-progress-store';
import { PrismaCourierInvoiceStore } from '../../src/modules/reporting/infrastructure/prisma-courier-invoice-store';
import { PrismaDeliveryCostStore } from '../../src/modules/reporting/infrastructure/prisma-delivery-cost-store';
import { PrismaOrderNetRevenueStore } from '../../src/modules/reporting/infrastructure/prisma-order-net-revenue-store';
import type {
  CourierInvoiceReport,
  DeliveryReportCosts,
  ShippingReportingFacade,
} from '../../src/modules/shipping';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
import { expectSystemOnly, openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// Reporting's delivery cost facts on PostgreSQL (delivery cost report, PR 1.3), for both Market
// fixtures, as the application role: what the owners' reporting facades answer becomes one row per
// courier seller order through the event worker, the nightly reconcile and the backfill. The rule
// itself is in src/modules/reporting/domain/delivery-cost.spec.ts, the owners' own reads in
// ordering-reporting-reads, shipping-delivery-costs and reporting-ledger db-specs; here the owners
// are in memory, so a test can change what one of them says between two events.

const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const NOW = Temporal.Instant.from('2032-05-10T02:00:00Z');
/** 1 May 2032 in both zones, still 30 April in UTC. */
const PAID = Temporal.Instant.from('2032-04-30T15:30:00Z');
const PRICE = 1200n;
const QUOTE = 1000n;

describe.each(TEST_MARKETS)('reporting delivery costs in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = CURRENCIES[code] as string;
  const minor = (amount: bigint) => money(amount, currency);
  const system = (target: MarketContext = market): CallContext => testCallContext(target, 'system');
  const clock = new FixedClock(NOW);
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  const zone = {
    zoneOf: (target: MarketContext) => ZONES[target.marketId] as string,
    currencyOf: (target: MarketContext) => CURRENCIES[target.marketId] as string,
  };
  let db: Persistence;
  let deps: DeliveryBackfillDependencies & CourierInvoicesDependencies;

  // What each owner holds, by seller order id: the owners' side of the facades.
  const facts = new Map<string, DeliveryReportFacts>();
  const costs = new Map<string, DeliveryReportCosts>();
  const credits = new Map<string, DeliveryCredit>();
  const regions = new Map<string, string>();
  /** Confirmed courier invoices and the seller orders on them. */
  const invoices = new Map<string, CourierInvoiceReport>();
  const billed = new Map<string, string[]>();
  let changedInvoices: string[] = [];
  const changed = { orders: [] as string[], couriers: [] as string[], refunds: [] as string[] };
  let history: string[] = [];
  const asked = { credits: [] as string[], windows: [] as { from: unknown; to: unknown }[] };
  let failing: 'ordering' | 'shipping' | null = null;
  /** Runs once, after ordering was read and before shipping is. */
  let betweenReads: (() => Promise<void>) | null = null;

  /** Ids in order after the cursor, as the owners page them. */
  const page = (all: readonly string[], after: string | null, limit: number) => {
    const rest = [...all].sort().filter((id) => after === null || id > after);
    const items = rest.slice(0, limit);
    return { items, next: rest.length > limit ? (items[items.length - 1] ?? null) : null };
  };
  const ordering = {
    deliveryReportFacts: (context: CallContext, request: { sellerOrderIds: readonly string[] }) =>
      Promise.resolve(
        failing === 'ordering'
          ? err({ code: 'access.denied' })
          : ok(
              context.market.marketId === market.marketId
                ? request.sellerOrderIds.flatMap((id) => facts.get(id) ?? [])
                : [],
            ),
      ),
    sellerOrdersChanged: (
      _context: CallContext,
      request: { window: { from: unknown; to: unknown }; after: string | null; limit: number },
    ) => {
      asked.windows.push(request.window);
      const all = request.window.from === null ? history : changed.orders;
      const read = page(all, request.after, request.limit);
      return Promise.resolve(
        ok({
          items: read.items.map((sellerOrderId) => ({ sellerOrderId })),
          next: read.next,
        }),
      );
    },
    refundsSucceeded: (_context: CallContext, request: { after: string | null; limit: number }) =>
      Promise.resolve(ok(page(changed.refunds, request.after, request.limit))),
    // In these tests a refund has the id of its seller order.
    refundReportFacts: (_context: CallContext, request: { refundIds: readonly string[] }) =>
      Promise.resolve(ok(request.refundIds.map((sellerOrderId) => ({ sellerOrderId })))),
  } as unknown as OrderingReportingFacade;
  const shipping = {
    deliveryReportCosts: async (
      _context: CallContext,
      request: { sellerOrderIds: readonly string[] },
    ) => {
      const pause = betweenReads;
      betweenReads = null;
      await pause?.();
      if (failing === 'shipping') return err({ code: 'shipping.unavailable' });
      return ok(
        new Map(
          request.sellerOrderIds.flatMap((id) => {
            const found = costs.get(id);
            return found === undefined ? [] : [[id, found] as const];
          }),
        ),
      );
    },
    deliveryRegions: (_context: CallContext, request: { quoteIds: readonly string[] }) =>
      Promise.resolve(
        ok({
          quotes: new Map(
            request.quoteIds.flatMap((id) => {
              const found = regions.get(id);
              return found === undefined ? [] : [[id, found] as const];
            }),
          ),
          pickups: new Map(),
        }),
      ),
    deliveriesChanged: (_context: CallContext, request: { after: string | null; limit: number }) =>
      Promise.resolve(ok(page(changed.couriers, request.after, request.limit))),
    courierInvoices: (_context: CallContext, request: { invoiceIds: readonly string[] }) =>
      Promise.resolve(
        failing === 'shipping'
          ? err({ code: 'shipping.unavailable' })
          : ok(request.invoiceIds.flatMap((id) => invoices.get(id) ?? [])),
      ),
    courierInvoiceDeliveries: (
      _context: CallContext,
      request: { invoiceId: string; after: string | null; limit: number },
    ) => {
      const sellerOrderIds = billed.get(request.invoiceId);
      return Promise.resolve(
        sellerOrderIds === undefined
          ? err({ code: 'shipping.unavailable' })
          : ok(page(sellerOrderIds, request.after, request.limit)),
      );
    },
    courierInvoicesChanged: (
      _context: CallContext,
      request: { after: string | null; limit: number },
    ) => Promise.resolve(ok(page(changedInvoices, request.after, request.limit))),
  } as unknown as ShippingReportingFacade;
  const ledger = {
    deliveryCredits: (_context: CallContext, request: { sellerOrderIds: readonly string[] }) => {
      // As the real facade: an empty list is refused.
      if (request.sellerOrderIds.length === 0) {
        return Promise.resolve(err({ code: 'validation.failed' as const }));
      }
      asked.credits.push(...request.sellerOrderIds);
      return Promise.resolve(ok(request.sellerOrderIds.flatMap((id) => credits.get(id) ?? [])));
    },
  };

  beforeAll(() => {
    db = createPersistence();
    const now = () => clock.now();
    const store = new PrismaDeliveryCostStore(db.service, now);
    deps = {
      unitOfWork: db.unitOfWork,
      sources: new FacadeDeliveryCostSources(ordering, shipping, ledger),
      store,
      recorder: new DeliveryCostRecorder({
        store,
        zone,
        orders: new OrderNetRevenueRecorder({
          store: new PrismaOrderNetRevenueStore(db.service, now),
          zone,
        }),
      }),
      clock,
      progress: new PrismaBackfillProgressStore(db.service, now),
      invoiceSources: new FacadeCourierInvoiceSources(shipping),
      invoiceStore: new PrismaCourierInvoiceStore(db.service, now),
    };
  });
  afterAll(() => db.close());
  beforeEach(() => {
    for (const map of [facts, costs, credits, regions, invoices, billed]) map.clear();
    changedInvoices = [];
    Object.assign(changed, { orders: [], couriers: [], refunds: [] });
    history = [];
    asked.credits = [];
    asked.windows = [];
    failing = null;
    betweenReads = null;
  });

  /** A paid order the owners know: accepted and quoted, no courier yet. */
  const placed = (over: Partial<DeliveryReportFacts> = {}) => {
    const fact: DeliveryReportFacts = {
      orderId: ids.next<'Order'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      sellerId: ids.next<'Seller'>(),
      currency,
      paidAt: PAID,
      deliveryMethod: 'instant',
      stage: 'to-prepare',
      fulfilment: 'to-ship',
      attention: null,
      cancelledAt: null,
      refundedInFull: false,
      courierBookedAt: null,
      quote: {
        quoteId: ids.next<'DeliveryQuote'>(),
        fleet: 'uber_direct',
        amount: QUOTE,
        margin: PRICE - QUOTE,
      },
      price: PRICE,
      discount: 0n,
      freeDeliveryReason: null,
      refunded: 0n,
      ...over,
    };
    facts.set(fact.sellerOrderId, fact);
    return fact;
  };
  const change = (id: string, over: Partial<DeliveryReportFacts>) =>
    facts.set(id, { ...(facts.get(id) as DeliveryReportFacts), ...over });
  const booked = (id: string, over: Partial<DeliveryReportCosts> = {}) =>
    costs.set(id, {
      booking: { fleet: 'uber_direct', progress: 'booked' },
      fallback: null,
      fees: null,
      invoiced: null,
      charged: null,
      ...over,
    });

  const deliver = (
    request: DeliveryCostsRequest,
    target: MarketContext = market,
    eventId = ids.next<'event'>(),
  ) =>
    new RecordDeliveryCosts(openGate(), deps).execute(system(target), {
      delivery: issueDelivery(
        { eventId, subscriber: 'reporting.delivery-cost-paid', attempt: 1 },
        target,
        () => clock.now(),
      ),
      request,
    });
  const record = async (id: string) => {
    const done = await deliver({ sellerOrderIds: [id] });
    if (!done.ok) throw new Error(done.error.code);
  };
  const reconcile = () => new ReconcileDeliveryCosts(openGate(), deps).execute(system(), {});
  const rowOf = async (id: string, target: MarketContext = market) => {
    const read = await db.unitOfWork.run(
      target,
      async () =>
        ok(
          await db.service.tx(target).reportingDeliveryCost.findFirst({
            where: { marketId: target.marketId, sellerOrderId: id },
          }),
        ),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('unit failed');
    return read.value;
  };

  it('records a paid order on its Market day, then its courier, its refund and its fee', async () => {
    const o = placed({ discount: 300n, freeDeliveryReason: 'offer' });
    regions.set(o.quote!.quoteId, 'QLD');
    expect(await deliver({ sellerOrderIds: [o.sellerOrderId] })).toEqual(
      ok({ handled: true, deliveries: 1 }),
    );
    const at = new Date(NOW.epochMilliseconds);
    expect(await rowOf(o.sellerOrderId)).toEqual({
      marketId: market.marketId,
      tenantId: market.tenantId,
      sellerOrderId: o.sellerOrderId,
      orderId: o.orderId,
      sellerId: o.sellerId,
      currency,
      paidAt: new Date(PAID.epochMilliseconds),
      paidDay: new Date('2032-05-01T00:00:00Z'),
      deliveryMethod: 'instant',
      deliveryState: 'QLD',
      stage: 'to-prepare',
      quotedFleet: 'uber_direct',
      bookedFleet: null,
      priceAmount: 1200n,
      discountAmount: 300n,
      freeDeliveryReason: 'offer',
      refundedAmount: 0n,
      buyerPaidAmount: 900n,
      quoteAmount: 1000n,
      marginAmount: 200n,
      bookedPriceAmount: null,
      courierEstimateAmount: null,
      courierPriceAmount: null,
      priceSource: null,
      feesAmount: 0n,
      invoiceOtherAmount: 0n,
      disputedCharges: 0,
      disputedAmount: 0n,
      creditedByMistakeAmount: 0n,
      costStatus: 'waiting',
      costAmount: null,
      resultAmount: null,
      readAt: at,
      recordedAt: at,
    });

    // Shipping removed the quote after a day: the region stays.
    regions.clear();
    clock.advance(Temporal.Duration.from({ minutes: 5 }));
    booked(o.sellerOrderId, { fallback: { fleet: 'zoom2u', price: minor(1100n) } });
    credits.set(o.sellerOrderId, {
      sellerOrderId: o.sellerOrderId,
      credited: 1200n,
      returned: 200n,
      currency,
    });
    await record(o.sellerOrderId);
    expect(await rowOf(o.sellerOrderId)).toMatchObject({
      deliveryState: 'QLD',
      bookedFleet: 'zoom2u',
      bookedPriceAmount: 1100n,
      creditedByMistakeAmount: 1000n,
      costStatus: 'estimate',
      costAmount: 1100n,
      resultAmount: -1200n,
      recordedAt: at,
    });

    change(o.sellerOrderId, { refunded: 400n, stage: 'delivered', fulfilment: 'delivered' });
    booked(o.sellerOrderId, { fees: minor(50n) });
    await record(o.sellerOrderId);
    expect(await rowOf(o.sellerOrderId)).toMatchObject({
      paidDay: new Date('2032-05-01T00:00:00Z'),
      stage: 'delivered',
      buyerPaidAmount: 500n,
      bookedPriceAmount: null,
      courierPriceAmount: 1000n,
      feesAmount: 50n,
      resultAmount: -1550n,
    });
  });

  it('leaves out what is no courier delivery, and records an order older than quotes without a cost', async () => {
    const old = placed({ quote: null });
    credits.set(old.sellerOrderId, {
      sellerOrderId: old.sellerOrderId,
      credited: 1200n,
      returned: 0n,
      currency,
    });
    const pickup = ids.next<'SellerOrder'>();
    expect(await deliver({ sellerOrderIds: [old.sellerOrderId, pickup] })).toEqual(
      ok({ handled: true, deliveries: 1 }),
    );
    expect(await rowOf(pickup)).toBeNull();
    expect(await rowOf(old.sellerOrderId)).toMatchObject({
      costStatus: 'not-recorded',
      quotedFleet: null,
      quoteAmount: null,
      marginAmount: null,
      buyerPaidAmount: 1200n,
      // Its store delivered it: the money the ledger credited was no mistake.
      creditedByMistakeAmount: 0n,
      resultAmount: null,
    });
    expect(asked.credits).toEqual([]);
  });

  it("takes the region from reporting's own seller order once the quote is gone", async () => {
    const o = placed();
    const at = new Date(PAID.epochMilliseconds);
    await db.unitOfWork.run(market, async () => {
      await db.service.tx(market).reportingSellerOrder.createMany({
        data: [
          {
            marketId: market.marketId,
            tenantId: market.tenantId,
            sellerOrderId: o.sellerOrderId,
            orderId: o.orderId,
            sellerId: o.sellerId,
            currency,
            goodsAmount: 1n,
            goodsTaxAmount: 0n,
            units: 1,
            shippingAmount: 0n,
            shippingTaxAmount: 0n,
            deliveryMethod: 'instant',
            deliveryState: 'NSW',
            recordedAt: at,
            updatedAt: at,
          },
        ],
      });
      return ok(undefined);
    });
    await record(o.sellerOrderId);
    expect(await rowOf(o.sellerOrderId)).toMatchObject({ deliveryState: 'NSW' });
  });

  it('records an event once, and again after a read that failed', async () => {
    const o = placed();
    const eventId = ids.next<'event'>();
    const request = { sellerOrderIds: [o.sellerOrderId] };
    failing = 'shipping';
    const failed = await deliver(request, market, eventId);
    expect(!failed.ok && failed.error.code).toBe('reporting.source-unavailable');
    expect(await rowOf(o.sellerOrderId)).toBeNull();
    failing = null;
    expect(await deliver(request, market, eventId)).toEqual(ok({ handled: true, deliveries: 1 }));
    expect(await deliver(request, market, eventId)).toEqual(ok({ handled: false, deliveries: 0 }));
  });

  it('never puts back figures that were read before the stored ones', async () => {
    for (const known of [true, false]) {
      const o = placed();
      if (known) await record(o.sellerOrderId);
      // A slow worker reads ordering, then the refund and the booking happen and are recorded.
      betweenReads = async () => {
        clock.advance(Temporal.Duration.from({ seconds: 1 }));
        change(o.sellerOrderId, { refunded: 1200n });
        booked(o.sellerOrderId);
        await record(o.sellerOrderId);
      };
      await record(o.sellerOrderId);
      expect(await rowOf(o.sellerOrderId)).toMatchObject({
        refundedAmount: 1200n,
        costStatus: 'estimate',
        resultAmount: -1000n,
      });
    }
  });

  it('lets the later read win when two workers write one new delivery together', async () => {
    const o = placed();
    const earlier = { sellerOrderIds: [o.sellerOrderId] };
    const slow = deps.sources.deliveries(system(), earlier.sellerOrderIds);
    const read = await slow;
    if (!read.ok) throw new Error(read.error.code);
    const readAt = clock.now();
    const source = read.value[0]!;
    const later = { source: { ...source, refunded: 700n }, readAt: readAt.add({ seconds: 1 }) };
    const write = (one: { source: typeof source; readAt: Temporal.Instant }) =>
      db.unitOfWork.run(market, async () => ok(await deps.recorder.record(market, [one])));
    await Promise.all([write({ source, readAt }), write(later), write({ source, readAt })]);
    expect(await rowOf(o.sellerOrderId)).toMatchObject({ refundedAmount: 700n });
  });

  it('reads the recorded parts of a cancelled order again, and nothing for an unknown order', async () => {
    const orderId = ids.next<'Order'>();
    const parts = [placed({ orderId }), placed({ orderId })];
    await deliver({ sellerOrderIds: parts.map((part) => part.sellerOrderId) });
    booked(parts[1]!.sellerOrderId, {
      booking: { fleet: 'uber_direct', progress: 'cancelled' },
      fees: minor(300n),
    });
    for (const part of parts) {
      change(part.sellerOrderId, {
        stage: 'cancelled',
        cancelledAt: clock.now(),
        refundedInFull: true,
        refunded: 1200n,
      });
    }
    expect(await deliver({ orderId })).toEqual(ok({ handled: true, deliveries: 2 }));
    expect(await rowOf(parts[0]!.sellerOrderId)).toMatchObject({
      costStatus: 'not-counted',
      resultAmount: null,
    });
    expect(await rowOf(parts[1]!.sellerOrderId)).toMatchObject({
      costStatus: 'estimate',
      courierPriceAmount: 0n,
      resultAmount: -300n,
    });
    expect(await deliver({ orderId: ids.next<'Order'>() })).toEqual(
      ok({ handled: true, deliveries: 0 }),
    );
  });

  it('refuses a changed identity, another currency and a malformed request', async () => {
    const o = placed();
    await record(o.sellerOrderId);
    for (const over of [
      { orderId: ids.next<'Order'>() },
      { sellerId: ids.next<'Seller'>() },
      { paidAt: PAID.add({ hours: 1 }) },
    ]) {
      facts.set(o.sellerOrderId, { ...o, ...over });
      await expect(record(o.sellerOrderId)).rejects.toThrow(ReportingFactConflict);
    }
    facts.set(o.sellerOrderId, { ...o, currency: CURRENCIES[other.marketId] as string });
    await expect(record(o.sellerOrderId)).rejects.toThrow(RangeError);
    for (const request of [
      { sellerOrderIds: ['nope'] },
      { sellerOrderIds: null },
      { orderId: 'nope' },
    ]) {
      const refused = await deliver(request as never);
      expect(!refused.ok && refused.error.code).toBe('validation.failed');
    }
  });

  it('keeps the Markets apart and admits only the system actor', async () => {
    const o = placed();
    await record(o.sellerOrderId);
    expect(await rowOf(o.sellerOrderId, other)).toBeNull();
    expect(await deliver({ orderId: o.orderId }, other)).toEqual(
      ok({ handled: true, deliveries: 0 }),
    );
    await expectSystemOnly(code, (context) =>
      new ReconcileDeliveryCosts(openGate(), deps).execute(context, {}),
    );
    await expectSystemOnly(code, (context) =>
      new BackfillDeliveryCosts(openGate(), deps).execute(context, {}),
    );
    await expectSystemOnly(code, (context) =>
      new RecordDeliveryCosts(openGate(), deps).execute(context, {
        delivery: issueDelivery(
          { eventId: ids.next<'event'>(), subscriber: 'reporting.delivery-cost-paid', attempt: 1 },
          market,
          () => clock.now(),
        ),
        request: { sellerOrderIds: [] },
      }),
    );
  });

  describe('the nightly reconcile', () => {
    it('reads the changes of seven days on each side, and every open cost whatever its age', async () => {
      const [order, courier, refund, open, settled] = [
        placed(),
        placed(),
        placed(),
        placed(),
        placed(),
      ] as const;
      booked(settled.sellerOrderId);
      booked(courier.sellerOrderId);
      const all = [order, courier, refund, open, settled].map((o) => o.sellerOrderId);
      await deliver({ sellerOrderIds: all });
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      // No event tells reporting any of this.
      change(order.sellerOrderId, { stage: 'cancelled', cancelledAt: clock.now() });
      booked(courier.sellerOrderId, { fees: minor(250n) });
      change(refund.sellerOrderId, { refunded: 100n });
      booked(open.sellerOrderId);
      booked(settled.sellerOrderId, { fees: minor(999n) });
      changed.orders = [order.sellerOrderId];
      changed.couriers = [courier.sellerOrderId];
      changed.refunds = [refund.sellerOrderId];

      const done = await reconcile();
      expect(done.ok && done.value.failedFacts).toBe(0);
      expect(asked.windows).toEqual([
        { from: clock.now().subtract({ hours: 24 * 7 }), to: clock.now() },
      ]);
      expect((await rowOf(order.sellerOrderId))?.costStatus).toBe('not-counted');
      expect((await rowOf(courier.sellerOrderId))?.resultAmount).toBe(-50n);
      expect((await rowOf(refund.sellerOrderId))?.refundedAmount).toBe(100n);
      expect((await rowOf(open.sellerOrderId))?.costStatus).toBe('estimate');
      // Nothing named it and its cost was told: left alone.
      expect((await rowOf(settled.sellerOrderId))?.feesAmount).toBe(0n);
    });

    it('writes the good deliveries of a batch when one is refused, and reports it', async () => {
      const [good, bad, alsoGood] = [placed(), placed(), placed()] as const;
      changed.orders = [good, bad, alsoGood].map((o) => o.sellerOrderId);
      booked(bad.sellerOrderId, { fees: money(1n, CURRENCIES[other.marketId] as string) });
      const done = await reconcile();
      expect(done.ok && done.value.failedFacts).toBe(1);
      expect(await rowOf(good.sellerOrderId)).not.toBeNull();
      expect(await rowOf(bad.sellerOrderId)).toBeNull();
      expect(await rowOf(alsoGood.sellerOrderId)).not.toBeNull();
    });

    it('stops when an owner cannot be read', async () => {
      changed.orders = [placed().sellerOrderId];
      failing = 'ordering';
      const failed = await reconcile();
      expect(!failed.ok && failed.error.code).toBe('reporting.source-unavailable');
    });
  });

  describe('a confirmed courier invoice', () => {
    const NOTHING = { charges: 0, amount: minor(0n) };
    const bill = (id: string, price: bigint | null, disputed = NOTHING) =>
      booked(id, {
        invoiced: {
          price: price === null ? null : minor(price),
          cancelBilled: false,
          other: minor(0n),
          disputed,
        },
      });
    const issued = (sellerOrderIds: string[], unplaced = NOTHING) => {
      const invoiceId = ids.next<'CourierInvoice'>();
      invoices.set(invoiceId, {
        invoiceId,
        fleet: 'uber_direct',
        issuedOn: '2032-05-08',
        unplaced,
        billed: { amount: minor(5500n), tax: minor(500n) },
      });
      billed.set(invoiceId, sellerOrderIds);
      return invoiceId;
    };
    const tell = (invoiceId: string, eventId = ids.next<'event'>()) =>
      new RecordCourierInvoice(openGate(), deps).execute(system(), {
        delivery: issueDelivery(
          { eventId, subscriber: 'reporting.courier-invoice-confirmed', attempt: 1 },
          market,
          () => clock.now(),
        ),
        invoiceId,
      });
    const sync = (limits?: { maxPages: number; budgetMs: number }) =>
      limits === undefined
        ? new SyncCourierInvoices(openGate(), deps).execute(system(), {})
        : syncCourierInvoices(deps, system(), limits);
    const invoiceRow = async (invoiceId: string) => {
      const read = await db.unitOfWork.run(
        market,
        async () =>
          ok(
            await db.service.tx(market).reportingCourierInvoice.findFirst({
              where: { marketId: market.marketId, invoiceId },
            }),
          ),
        { readOnly: true },
      );
      return read.ok ? read.value : null;
    };

    it('confirms the cost of its deliveries, and a Void returns them to the estimate', async () => {
      const [dearer, disputed] = [placed(), placed()] as const;
      for (const o of [dearer, disputed]) {
        booked(o.sellerOrderId);
        await record(o.sellerOrderId);
      }
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      bill(dearer.sellerOrderId, 1300n);
      bill(disputed.sellerOrderId, null, { charges: 1, amount: minor(1500n) });
      const invoiceId = issued([dearer.sellerOrderId, disputed.sellerOrderId], {
        charges: 2,
        amount: minor(700n),
      });
      const eventId = ids.next<'event'>();
      expect(await tell(invoiceId, eventId)).toEqual(ok({ handled: true }));
      // The event only asks: the deliveries are read by the job, in pages.
      expect((await rowOf(dearer.sellerOrderId))?.costStatus).toBe('estimate');
      expect(await invoiceRow(invoiceId)).toMatchObject({
        tenantId: market.tenantId,
        fleet: 'uber_direct',
        currency,
        issuedOn: new Date('2032-05-08T00:00:00Z'),
        unplacedCharges: 2,
        unplacedAmount: 700n,
        billedAmount: 5500n,
        billedTaxAmount: 500n,
        syncFinishedAt: null,
      });
      expect(await sync()).toEqual(
        ok({ deliveries: 2, failedFacts: 0, pages: 1, invoicesFinished: 1 }),
      );
      expect(await rowOf(dearer.sellerOrderId)).toMatchObject({
        costStatus: 'confirmed',
        courierEstimateAmount: 1000n,
        courierPriceAmount: 1300n,
        costAmount: 1300n,
        resultAmount: -100n,
      });
      expect(await rowOf(disputed.sellerOrderId)).toMatchObject({
        costStatus: 'estimate',
        disputedCharges: 1,
        disputedAmount: 1500n,
        costAmount: 1000n,
      });
      // The same event again asks for nothing.
      expect(await tell(invoiceId, eventId)).toEqual(ok({ handled: false }));
      expect(await sync()).toMatchObject({ value: { pages: 0 } });

      clock.advance(Temporal.Duration.from({ hours: 1 }));
      booked(dearer.sellerOrderId);
      booked(disputed.sellerOrderId);
      invoices.set(invoiceId, {
        ...invoices.get(invoiceId)!,
        unplaced: NOTHING,
        billed: { amount: minor(0n), tax: minor(0n) },
      });
      expect(await tell(invoiceId)).toEqual(ok({ handled: true }));
      expect(await sync()).toMatchObject({ value: { deliveries: 2, invoicesFinished: 1 } });
      expect(await rowOf(dearer.sellerOrderId)).toMatchObject({
        costStatus: 'estimate',
        courierPriceAmount: 1000n,
        resultAmount: 200n,
      });
      expect(await rowOf(disputed.sellerOrderId)).toMatchObject({
        disputedCharges: 0,
        disputedAmount: 0n,
      });
      expect(await invoiceRow(invoiceId)).toMatchObject({
        unplacedCharges: 0,
        unplacedAmount: 0n,
        billedAmount: 0n,
        billedTaxAmount: 0n,
      });
    });

    it('goes on from the last page, starts again when asked again, and passes a refusal over', async () => {
      const orders = Array.from({ length: 101 }, () => placed());
      const all = orders.map((o) => o.sellerOrderId).sort();
      for (const id of all) bill(id, 1100n);
      const bad = facts.get(all[2]!)!;
      facts.set(bad.sellerOrderId, { ...bad, refunded: -1n });
      const invoiceId = issued(all);
      await tell(invoiceId);
      const one = { maxPages: 1, budgetMs: 60_000 };
      expect(await sync(one)).toEqual(
        ok({ deliveries: 99, failedFacts: 1, pages: 1, invoicesFinished: 0 }),
      );
      expect(await rowOf(all[100]!)).toBeNull();
      expect(await invoiceRow(invoiceId)).toMatchObject({ syncAfter: all[99], syncFailedFacts: 1 });
      const stale = await db.unitOfWork.run(
        market,
        async () => ok(await deps.invoiceStore.pending(market, 1)),
        { readOnly: true },
      );
      if (!stale.ok) throw new Error('unit failed');

      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      await tell(invoiceId);
      // A run that read the cursor before the second event cannot move the new one on.
      const moved = await db.unitOfWork.run(market, async () =>
        ok(
          await deps.invoiceStore.advance(market, stale.value[0]!, {
            after: all[100]!,
            failedFacts: 0,
            finished: true,
          }),
        ),
      );
      expect(moved).toEqual(ok(false));
      expect(await sync()).toEqual(
        ok({ deliveries: 100, failedFacts: 1, pages: 2, invoicesFinished: 1 }),
      );
      expect((await rowOf(all[100]!))?.costStatus).toBe('confirmed');
      expect((await invoiceRow(invoiceId))?.syncFinishedAt).not.toBeNull();
    });

    it('passes an invoice that fails over, so the ones behind it are read in the same run', async () => {
      const [stuck, behind] = [placed(), placed()] as const;
      for (const o of [stuck, behind]) bill(o.sellerOrderId, 1100n);
      const first = issued([stuck.sellerOrderId]);
      await tell(first);
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      const second = issued([behind.sellerOrderId]);
      await tell(second);
      billed.delete(first);
      const run = await sync();
      expect(!run.ok && run.error.code).toBe('reporting.source-unavailable');
      expect((await rowOf(behind.sellerOrderId))?.costStatus).toBe('confirmed');
      expect((await invoiceRow(second))?.syncFinishedAt).not.toBeNull();
      expect(await invoiceRow(first)).toMatchObject({ syncAfter: null, syncFinishedAt: null });
      // The next run tries it again.
      billed.set(first, [stuck.sellerOrderId]);
      expect(await sync()).toEqual(
        ok({ deliveries: 1, failedFacts: 0, pages: 1, invoicesFinished: 1 }),
      );
      expect((await rowOf(stuck.sellerOrderId))?.costStatus).toBe('confirmed');
    });

    it('is retried while shipping cannot answer, and refuses a malformed id or a changed invoice', async () => {
      const invoiceId = issued([]);
      failing = 'shipping';
      const failed = await tell(invoiceId);
      expect(!failed.ok && failed.error.code).toBe('reporting.source-unavailable');
      failing = null;
      const unknown = await tell(ids.next());
      expect(!unknown.ok && unknown.error.code).toBe('reporting.source-unavailable');
      const malformed = await tell('nope');
      expect(!malformed.ok && malformed.error.code).toBe('validation.failed');
      expect(await tell(invoiceId)).toEqual(ok({ handled: true }));
      // No delivery on it: the next run finishes it.
      expect(await sync()).toMatchObject({ value: { deliveries: 0, invoicesFinished: 1 } });
      invoices.set(invoiceId, { ...invoices.get(invoiceId)!, issuedOn: '2032-05-09' });
      await expect(tell(invoiceId)).rejects.toThrow(ReportingFactConflict);
    });

    it('is recorded by the nightly reconcile too, never with an older read', async () => {
      const invoiceId = issued([], { charges: 1, amount: minor(90n) });
      changedInvoices = [invoiceId];
      const done = await reconcile();
      expect(done).toMatchObject({ ok: true, value: { invoices: 1 } });
      expect(await invoiceRow(invoiceId)).toMatchObject({ unplacedCharges: 1 });
      expect((await invoiceRow(invoiceId))?.syncFinishedAt).not.toBeNull();
      const readAt = clock.now().subtract({ minutes: 1 });
      await db.unitOfWork.run(market, async () => {
        await deps.invoiceStore.put(market, [
          {
            source: {
              ...invoices.get(invoiceId)!,
              issuedOn: '2032-05-08' as never,
              unplaced: NOTHING,
            },
            readAt,
          },
        ]);
        return ok(null);
      });
      expect(await invoiceRow(invoiceId)).toMatchObject({
        unplacedCharges: 1,
        unplacedAmount: 90n,
      });
    });

    it('admits only the system actor', async () => {
      await expectSystemOnly(code, (context) =>
        new SyncCourierInvoices(openGate(), deps).execute(context, {}),
      );
      await expectSystemOnly(code, (context) =>
        new RecordCourierInvoice(openGate(), deps).execute(context, {
          delivery: issueDelivery(
            {
              eventId: ids.next<'event'>(),
              subscriber: 'reporting.courier-invoice-confirmed',
              attempt: 1,
            },
            market,
            () => clock.now(),
          ),
          invoiceId: ids.next(),
        }),
      );
    });
  });

  describe('the backfill', () => {
    const limits = { maxPages: 1, budgetMs: 60_000 };
    const run = () => backfillDeliveryCosts(deps, system(), limits);

    it('goes on from the last page saved, keeps its window end and then stops', async () => {
      const orders = Array.from({ length: 101 }, () => placed());
      history = orders.map((o) => o.sellerOrderId).sort();
      // Chosen from the sorted ids: ids of one millisecond have no order, and this one must be
      // among the 100 of the first page.
      const bad = facts.get(history[3]!)!;
      facts.set(bad.sellerOrderId, { ...bad, refunded: -1n });
      const startedAt = clock.now();

      failing = 'ordering';
      expect((await run()).ok).toBe(false);
      failing = null;
      clock.advance(Temporal.Duration.from({ minutes: 5 }));
      // The refused delivery is counted and passed over.
      expect(await run()).toEqual(
        ok({ deliveries: 99, failedFacts: 1, pages: 1, finished: false }),
      );
      expect(await rowOf(history[100]!)).toBeNull();
      expect(await run()).toEqual(ok({ deliveries: 1, failedFacts: 0, pages: 1, finished: true }));
      expect(await rowOf(history[100]!)).toMatchObject({ costStatus: 'waiting' });
      expect(await rowOf(bad.sellerOrderId)).toBeNull();
      const reads = asked.windows.length;
      expect(await run()).toEqual(ok({ deliveries: 0, failedFacts: 0, pages: 0, finished: true }));
      expect(asked.windows).toHaveLength(reads);
      // Every read had the end fixed by the first run, also after the clock moved on.
      expect(new Set(asked.windows.map((window) => String(window.to)))).toEqual(
        new Set([startedAt.toString()]),
      );
    });
  });

  describe('the backfill of the invoice tax', () => {
    it('records every invoice again, page by page, and the job runs it beside the deliveries', async () => {
      const all = Array.from({ length: 101 }, () => ids.next<'CourierInvoice'>()).sort();
      for (const invoiceId of all) {
        invoices.set(invoiceId, {
          invoiceId,
          fleet: 'uber_direct',
          issuedOn: '2032-05-08',
          unplaced: { charges: 0, amount: minor(0n) },
          billed: { amount: minor(1100n), tax: null },
        });
      }
      const where = { marketId: market.marketId, invoiceId: { in: all } };
      const rows = async () => {
        const read = await db.unitOfWork.run(
          market,
          async () => ok(await db.service.tx(market).reportingCourierInvoice.findMany({ where })),
          { readOnly: true },
        );
        return read.ok ? read.value : [];
      };
      // As a release before the columns recorded them.
      changedInvoices = all;
      expect((await reconcile()).ok).toBe(true);
      await db.unitOfWork.run(market, async () =>
        ok(
          await db.service.tx(market).reportingCourierInvoice.updateMany({
            where,
            data: { billedAmount: null, billedTaxAmount: null },
          }),
        ),
      );
      const known = all[0]!;
      invoices.set(known, {
        ...invoices.get(known)!,
        billed: { amount: minor(-1100n), tax: minor(-100n) },
      });

      expect(await backfillInvoiceTax(deps, system(), 1)).toEqual(
        ok({ invoices: 100, pages: 1, finished: false }),
      );
      expect((await rows()).filter((row) => row.billedAmount === null)).toHaveLength(1);
      const job = await new BackfillDeliveryCosts(openGate(), deps).execute(system(), {});
      expect(job).toMatchObject({ value: { invoices: 1 } });
      const done = await rows();
      expect(done.filter((row) => row.billedAmount === 1100n)).toHaveLength(100);
      // A tax the courier did not state stays unknown; a credit note is below zero.
      expect(done.filter((row) => row.billedTaxAmount === null)).toHaveLength(100);
      expect(done.find((row) => row.invoiceId === known)).toMatchObject({
        billedAmount: -1100n,
        billedTaxAmount: -100n,
      });
      expect(await backfillInvoiceTax(deps, system())).toEqual(
        ok({ invoices: 0, pages: 0, finished: true }),
      );
    });
  });

  it('refuses in the database figures that do not add up', async () => {
    const o = placed();
    booked(o.sellerOrderId);
    await record(o.sellerOrderId);
    const good = await rowOf(o.sellerOrderId);
    const write = (data: object) =>
      db.unitOfWork.run(market, async () => {
        await db.service.tx(market).reportingDeliveryCost.updateMany({
          where: { marketId: market.marketId, sellerOrderId: o.sellerOrderId },
          data,
        });
        return ok(undefined);
      });
    for (const data of [
      { resultAmount: 1n },
      { buyerPaidAmount: 1n },
      { costStatus: 'unknown' },
      { costStatus: 'waiting', costAmount: null, resultAmount: null },
      { resultAmount: null },
      // Only a confirmed cost may differ from the price expected.
      { courierPriceAmount: 1100n, costAmount: 1100n, resultAmount: 100n },
      { invoiceOtherAmount: 5n },
      { disputedAmount: 5n },
      { quoteAmount: null },
      { freeDeliveryReason: 'offer' },
      { quotedFleet: 'Uber Direct' },
      { deliveryState: '4000' },
      // The identity has no UPDATE grant.
      { orderId: ids.next<'Order'>() },
    ]) {
      await expect(write(data)).rejects.toThrow();
    }
    expect(await rowOf(o.sellerOrderId)).toEqual(good);
  });
});
