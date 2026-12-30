import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { LedgerRecorder } from '../../src/modules/reporting/application/ledger-recorder';
import type { NetRevenueBackfillDependencies } from '../../src/modules/reporting/application/order-net-revenue-backfill';
import type { NetRevenueReconcileDependencies } from '../../src/modules/reporting/application/order-net-revenue-reconcile';
import {
  OrderNetRevenueRecorder,
  PlatformCreditRecorder,
} from '../../src/modules/reporting/application/order-net-revenue-recorder';
import type { NetRevenueRequest } from '../../src/modules/reporting/application/order-net-revenue-sync';
import type { BackfillKind } from '../../src/modules/reporting/application/ports/backfill-progress-store';
import type { LedgerSourceEntry } from '../../src/modules/reporting/application/ports/ledger-sources';
import type {
  OrderChangeList,
  OrderNetRevenueRead,
  OrderNetRevenueSources,
} from '../../src/modules/reporting/application/ports/order-net-revenue-sources';
import type { SourceWindow } from '../../src/modules/reporting/application/ports/report-sources';
import { BackfillNetRevenue } from '../../src/modules/reporting/application/use-cases/backfill-net-revenue.use-case';
import { ReconcileNetRevenue } from '../../src/modules/reporting/application/use-cases/reconcile-net-revenue.use-case';
import { RecordNetRevenue } from '../../src/modules/reporting/application/use-cases/record-net-revenue.use-case';
import type {
  PlatformCredit,
  PlatformCreditSource,
} from '../../src/modules/reporting/domain/order-net-revenue';
import { PrismaBackfillProgressStore } from '../../src/modules/reporting/infrastructure/prisma-backfill-progress-store';
import { PrismaLedgerFactStore } from '../../src/modules/reporting/infrastructure/prisma-ledger-fact-store';
import {
  PrismaOrderNetRevenueStore,
  PrismaPlatformCreditStore,
} from '../../src/modules/reporting/infrastructure/prisma-order-net-revenue-store';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
import { TransactionConflictError } from '../../src/platform/unit-of-work/errors';
import { expectSystemOnly, openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, gate, marketOf, type Persistence } from './persistence-support';
import { netRevenueSyncTestDatabaseUrl } from './test-database';
import { feeChargeOf } from '../support/fee-charge';

// How net revenue stays right on PostgreSQL (net revenue, PR 2.2), for both Market fixtures, as the
// application role: the event worker, the nightly check and the history backfill. The owners are in
// memory, so a test can change what one of them says between two runs; the owners' own reads are in
// the facade's unit spec and their modules' db-specs, the rule in domain/order-net-revenue.spec.ts.

const ZONES: Record<string, string> = { AU: 'Australia/Brisbane', ZZ: 'Asia/Tokyo' };
const CURRENCIES: Record<string, string> = { AU: 'AUD', ZZ: 'JPY' };
const START = Temporal.Instant.from('2032-05-10T02:00:00Z');
const COMMISSION = 1200n;
const FEE = 174n;
const NET = COMMISSION - FEE;

describe.each(TEST_MARKETS)('keeping net revenue right in market %s (database)', (code) => {
  const market = marketOf(code);
  const currency = CURRENCIES[code] as string;
  const system = testCallContext(market, 'system');
  const clock = new FixedClock(START);
  const ids = new UuidV7IdGenerator(new FixedClock(START));
  const zone = {
    zoneOf: (target: MarketContext) => ZONES[target.marketId] as string,
    currencyOf: (target: MarketContext) => CURRENCIES[target.marketId] as string,
  };
  const daysAgo = (days: number) => clock.now().subtract({ hours: 24 * days });

  // What the owners hold.
  interface Held {
    readonly orderId: Id<'Order'>;
    readonly sellerOrderId: Id<'SellerOrder'>;
    readonly sellerId: Id<'Seller'>;
    paidAt: Temporal.Instant;
    currency: string;
    fee: bigint | null;
    lost: bigint;
  }
  const held = new Map<string, Held>();
  const ledgerRows = new Map<string, LedgerSourceEntry[]>();
  const given: Record<PlatformCreditSource, PlatformCredit[]> = {
    promotions: [],
    wallet: [],
    'wallet-points': [],
  };
  const changed: Record<OrderChangeList, string[]> = { orders: [], refunds: [] };
  let history: string[] = [];
  let failing = false;
  let reads: string[] = [];
  let windows: { readonly name: string; readonly window: SourceWindow }[] = [];
  const down = () => err({ code: 'reporting.source-unavailable' as const, cause: 'owner down' });

  const readOf = (order: Held, readAt: Temporal.Instant): OrderNetRevenueRead => {
    const goods = code === 'AU' ? { amount: 7500n, tax: 682n } : { amount: 8100n, tax: 600n };
    return {
      goods: {
        value: {
          orderId: order.orderId,
          currency: order.currency,
          paidAt: order.paidAt,
          sellerOrders: [
            {
              sellerOrderId: order.sellerOrderId,
              ledgerState: 'recorded',
              courier: false,
              lines: [
                {
                  orderLineId: order.sellerOrderId as string as Id<'OrderLine'>,
                  goods,
                  taxInclusive: code === 'AU',
                  platformDiscount: 0n,
                },
              ],
            },
          ],
          refunds: [],
          refundSales: [],
          ledgerCommission: COMMISSION,
        },
        readAt,
      },
      cashback: { value: [], readAt },
      fees: {
        value:
          order.fee === null
            ? { state: 'waiting', charges: [] }
            : {
                state: 'read',
                charges: order.fee === 0n ? [] : [feeChargeOf(order.fee, currency)],
              },
        readAt,
      },
      disputes: {
        value: {
          disputes:
            order.lost === 0n
              ? []
              : [
                  {
                    disputeId: order.orderId,
                    amount: order.lost,
                    currency,
                    inquiry: false,
                    closed: true,
                    fundsWithdrawn: true,
                    fundsReinstated: false,
                    outcome: 'lost',
                    ofOrderPayment: true,
                  } as never,
                ],
          ledger: [],
        },
        readAt,
      },
    };
  };
  /** One page of a keyset list, as the owners answer it. */
  const page = <T>(all: readonly T[], keyOf: (row: T) => string, after: string | null) => {
    const rest = [...all]
      .sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1))
      .filter((row) => after === null || keyOf(row) > after);
    const items = rest.slice(0, 100);
    const last = items[items.length - 1];
    return { items, next: rest.length > 100 && last !== undefined ? keyOf(last) : null };
  };
  const sources: OrderNetRevenueSources = {
    orders: (_context, orderIds, now) => {
      if (failing) return Promise.resolve(down());
      reads.push(...orderIds);
      return Promise.resolve(
        ok(
          orderIds.flatMap((id) => {
            const order = held.get(id);
            return order === undefined ? [] : [readOf(order, now())];
          }),
        ),
      );
    },
    credits: (_context, source, creditIds) =>
      Promise.resolve(
        failing
          ? down()
          : ok(given[source].filter((credit) => creditIds.includes(credit.creditId))),
      ),
    ordersChanged: (_context, list, window, after) => {
      windows.push({ name: list, window });
      if (failing) return Promise.resolve(down());
      const all = window.from === null ? history : changed[list];
      return Promise.resolve(ok(page(all, (id) => id, after)));
    },
    creditsGiven: (_context, source, window, after) => {
      windows.push({ name: source, window });
      return Promise.resolve(
        failing ? down() : ok(page(given[source], (credit) => credit.creditId, after)),
      );
    },
  };

  let db: Persistence;
  let deps: NetRevenueReconcileDependencies & NetRevenueBackfillDependencies;
  beforeAll(() => {
    db = createPersistence({ databaseUrl: netRevenueSyncTestDatabaseUrl() });
    const now = () => clock.now();
    const store = new PrismaOrderNetRevenueStore(db.service, now);
    const orders = new OrderNetRevenueRecorder({ store, zone });
    deps = {
      unitOfWork: db.unitOfWork,
      sources,
      store,
      zone,
      orders,
      credits: new PlatformCreditRecorder({
        store: new PrismaPlatformCreditStore(db.service, now),
        zone,
      }),
      clock,
      progress: new PrismaBackfillProgressStore(db.service, now),
      ledger: {
        unitOfWork: db.unitOfWork,
        sources: {
          entriesOf: (_context, sellerOrderIds) =>
            Promise.resolve(ok(sellerOrderIds.flatMap((id) => ledgerRows.get(id) ?? []))),
          entriesRecorded: () => Promise.reject(new Error('not used')),
        },
        recorder: new LedgerRecorder({
          store: new PrismaLedgerFactStore(db.service, now),
          zone,
          orders,
        }),
        clock,
      },
    };
  });
  afterAll(() => db.close());
  beforeEach(() => {
    // Orders of the cases before are unknown to the owners again, so nothing of them is read.
    held.clear();
    ledgerRows.clear();
    given.promotions = [];
    given.wallet = [];
    changed.orders = [];
    changed.refunds = [];
    history = [];
    failing = false;
    reads = [];
    windows = [];
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
  });

  const within = async <T>(work: () => Promise<T>): Promise<T> => {
    const done = await db.unitOfWork.run(market, async () => ok(await work()));
    if (!done.ok) throw new Error('unit failed');
    return done.value;
  };
  /** A paid order; `ledger` says whether reporting holds its ledger row yet. */
  const placed = async (over: Partial<Held> = {}, ledger = true): Promise<Held> => {
    const order: Held = {
      orderId: ids.next<'Order'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      sellerId: ids.next<'Seller'>(),
      paidAt: daysAgo(1),
      currency,
      fee: FEE,
      lost: 0n,
      ...over,
    };
    held.set(order.orderId, order);
    const row: LedgerSourceEntry = {
      entryId: ids.next<'LedgerEntry'>(),
      sellerOrderId: order.sellerOrderId,
      sellerId: order.sellerId,
      kind: 'commission',
      amount: COMMISSION,
      baseAmount: 8000n,
      currency,
      occurredAt: order.paidAt,
    };
    ledgerRows.set(order.sellerOrderId, [row]);
    if (ledger) await within(() => deps.ledger.recorder.record(market, [row]));
    return order;
  };
  const KIND_OF = {
    promotions: 'referrer-reward',
    wallet: 'admin-credit',
    'wallet-points': 'points-reward',
  } as const;
  const credit = (source: PlatformCreditSource, over: Partial<PlatformCredit> = {}) => {
    const value: PlatformCredit = {
      source,
      creditId: ids.next<'Credit'>(),
      kind: KIND_OF[source],
      currency,
      givenAt: daysAgo(3),
      amount: 1000n,
      takenBack: 0n,
      ...over,
    };
    given[source].push(value);
    return value;
  };
  const rowOf = (orderId: string) =>
    within(() =>
      db.service.tx(market).reportingOrderNetRevenue.findFirst({
        where: { marketId: market.marketId, orderId },
      }),
    );
  const creditOf = (creditId: string) =>
    within(() =>
      db.service.tx(market).reportingPlatformCredit.findFirst({
        where: { marketId: market.marketId, creditId },
      }),
    );

  const handle = (request: NetRevenueRequest, eventId = ids.next<'event'>(), context = system) =>
    new RecordNetRevenue(openGate(), deps).execute(context, {
      delivery: issueDelivery(
        { eventId, subscriber: 'reporting.net-revenue-paid', attempt: 1 },
        market,
        () => clock.now(),
      ),
      request,
    });
  const reconcile = (context = system) =>
    new ReconcileNetRevenue(openGate(), deps).execute(context, {});
  const backfill = (context = system) =>
    new BackfillNetRevenue(openGate(), deps).execute(context, {});

  describe('the event worker', () => {
    it('reads the whole order again at every event, once per event', async () => {
      const order = await placed({ fee: null });
      const eventId = ids.next<'event'>();
      expect(await handle({ orderId: order.orderId }, eventId)).toEqual(
        ok({ handled: true, recorded: 1 }),
      );
      expect(await rowOf(order.orderId)).toMatchObject({ status: 'waiting', feeState: 'waiting' });

      // The same event again does nothing, though the owner says more now; the next event does.
      order.fee = FEE;
      expect(await handle({ orderId: order.orderId }, eventId)).toEqual(
        ok({ handled: false, recorded: 0 }),
      );
      expect(await rowOf(order.orderId)).toMatchObject({ status: 'waiting' });
      await handle({ orderId: order.orderId });
      const row = await rowOf(order.orderId);
      expect(row).toMatchObject({ status: 'counted', netAmount: NET });
      await handle({ orderId: order.orderId });
      expect(await rowOf(order.orderId)).toEqual(row);
    });

    it('leaves the event undone while an owner cannot answer', async () => {
      const order = await placed();
      const eventId = ids.next<'event'>();
      failing = true;
      expect((await handle({ orderId: order.orderId }, eventId)).ok).toBe(false);
      expect(await rowOf(order.orderId)).toBeNull();
      failing = false;
      expect(await handle({ orderId: order.orderId }, eventId)).toEqual(
        ok({ handled: true, recorded: 1 }),
      );
      expect(await rowOf(order.orderId)).toMatchObject({ status: 'counted' });
    });

    it('is done with an order that is not paid, and refuses what is no id', async () => {
      expect(await handle({ orderId: ids.next<'Order'>() })).toEqual(
        ok({ handled: true, recorded: 0 }),
      );
      for (const request of [
        { orderId: 'x' },
        { source: 'wallet', creditId: 'x' },
        { source: 'elsewhere', creditId: ids.next<'Credit'>() },
      ]) {
        expect(await handle(request as NetRevenueRequest)).toEqual(
          err({ code: 'validation.failed' }),
        );
      }
    });

    it.each(['promotions', 'wallet'] as const)(
      'records a credit of %s given outside an order, then what is taken back of it',
      async (source) => {
        const value = credit(source);
        await handle({ source, creditId: value.creditId });
        expect(await creditOf(value.creditId)).toMatchObject({
          amount: 1000n,
          takenBackAmount: 0n,
        });
        given[source] = [{ ...value, takenBack: 400n }];
        await handle({ source, creditId: value.creditId });
        expect(await creditOf(value.creditId)).toMatchObject({ takenBackAmount: 400n });
      },
    );

    it('gives an event that met a held order row back, and handles it at its next delivery', async () => {
      const order = await placed();
      await handle({ orderId: order.orderId });
      order.fee = 200n;
      const locked = gate();
      const release = gate();
      const holder = within(async () => {
        await deps.store.lock(market, [
          {
            orderId: order.orderId,
            currency,
            paidAt: order.paidAt,
            paidDay: order.paidAt
              .toZonedDateTimeISO(zone.zoneOf(market))
              .toPlainDate()
              .toString() as never,
          },
        ]);
        locked.open();
        await release.opened;
      });
      await locked.opened;
      const eventId = ids.next<'event'>();
      // The wait ends at the role's lock_timeout (3 s) with 55P03: nothing is written, not even
      // the inbox row, and the error goes to the dispatcher, which delivers the event again.
      await expect(handle({ orderId: order.orderId }, eventId)).rejects.toThrow(
        TransactionConflictError,
      );
      release.open();
      await holder;
      expect(await rowOf(order.orderId)).toMatchObject({ feeAmount: FEE });
      expect(await handle({ orderId: order.orderId }, eventId)).toEqual(
        ok({ handled: true, recorded: 1 }),
      );
      expect(await rowOf(order.orderId)).toMatchObject({ feeAmount: 200n });
    });
  });

  describe('the nightly check', () => {
    it('settles an order that waited, whatever its age: a fee of zero has no event', async () => {
      const order = await placed({ fee: null, paidAt: daysAgo(400) });
      await handle({ orderId: order.orderId });
      order.fee = 0n;
      expect(await reconcile()).toEqual(
        ok({ orders: 1, corrected: 0, settled: 1, open: 0, credits: 0, failedFacts: 0 }),
      );
      expect(await rowOf(order.orderId)).toMatchObject({
        status: 'counted',
        feeAmount: 0n,
        netAmount: COMMISSION,
      });
    });

    it('fetches the ledger row that a lost event left out', async () => {
      const order = await placed({}, false);
      await handle({ orderId: order.orderId });
      expect(await rowOf(order.orderId)).toMatchObject({ commissionState: 'waiting' });
      // Also when the order was read already in this run.
      changed.orders = [order.orderId];
      expect(await reconcile()).toMatchObject({ ok: true, value: { settled: 1, failedFacts: 0 } });
      expect(await rowOf(order.orderId)).toMatchObject({ status: 'counted', netAmount: NET });
    });

    it('repairs a counted order that is wrong and reports it, once', async () => {
      const recent = await placed();
      // The last of the three nights that read an order at the age of 30 days.
      const old = await placed({ paidAt: daysAgo(32) });
      const refunded = await placed({ paidAt: daysAgo(20) });
      const untouched = await placed({ paidAt: daysAgo(33) });
      for (const order of [recent, old, refunded, untouched]) {
        await handle({ orderId: order.orderId });
      }
      reads = [];
      // Every event of these changes was lost.
      recent.fee = FEE + 1n;
      old.lost = 5000n;
      refunded.fee = FEE + 2n;
      changed.orders = [recent.orderId, recent.orderId];
      changed.refunds = [refunded.orderId, recent.orderId];
      expect(await reconcile()).toMatchObject({ ok: true, value: { orders: 3, corrected: 3 } });
      expect(await rowOf(recent.orderId)).toMatchObject({ netAmount: NET - 1n });
      expect(await rowOf(refunded.orderId)).toMatchObject({ netAmount: NET - 2n });
      expect(await rowOf(old.orderId)).toMatchObject({ lostDisputeAmount: 5000n });
      // Each order is read once in a run, and one that nothing points at is not read.
      expect(reads.filter((id) => id === recent.orderId)).toHaveLength(1);
      expect(reads).not.toContain(untouched.orderId);
      expect(await reconcile()).toMatchObject({ ok: true, value: { orders: 3, corrected: 0 } });
      expect(windows[0]?.window).toEqual({ from: daysAgo(7), to: clock.now() });
    });

    it('does not let one refused order stop the others of its batch', async () => {
      const orders = await Promise.all(Array.from({ length: 30 }, () => placed()));
      const bad = orders[7]!;
      bad.currency = 'EUR';
      changed.orders = orders.map((order) => order.orderId);
      expect(await reconcile()).toMatchObject({
        ok: true,
        value: { orders: 29, settled: 29, failedFacts: 1 },
      });
      expect(await rowOf(bad.orderId)).toBeNull();
      expect(await rowOf(orders[8]!.orderId)).toMatchObject({ status: 'counted' });
    });

    it('reads the credits of each source again', async () => {
      const reward = credit('promotions', { amount: 0n });
      const gift = credit('wallet');
      const points = credit('wallet-points');
      const wrong = credit('wallet', { currency: 'EUR' });
      expect(await reconcile()).toMatchObject({ ok: true, value: { credits: 3, failedFacts: 1 } });
      expect(await creditOf(reward.creditId)).toMatchObject({ amount: 0n });
      expect(await creditOf(gift.creditId)).toMatchObject({ kind: 'admin-credit', amount: 1000n });
      expect(await creditOf(points.creditId)).toMatchObject({ kind: 'points-reward' });
      expect(await creditOf(wrong.creditId)).toBeNull();
      expect(windows.at(-1)?.window.from).toEqual(daysAgo(90));
    });

    it('stops when an owner cannot answer', async () => {
      failing = true;
      expect((await reconcile()).ok).toBe(false);
    });
  });

  describe('the backfill', () => {
    const finish = (kind: BackfillKind) =>
      within(async () => {
        const now = new Date(clock.now().epochMilliseconds);
        await db.service.tx(market).reportingBackfillProgress.create({
          data: {
            marketId: market.marketId,
            tenantId: market.tenantId,
            kind,
            until: now,
            after: null,
            pages: 1,
            failedFacts: 0,
            startedAt: now,
            updatedAt: now,
            finishedAt: now,
          },
        });
      });

    it('waits for the facts it adds up, goes on from the last page and then changes nothing', async () => {
      const orders = await Promise.all(Array.from({ length: 101 }, () => placed()));
      history = orders.map((order) => order.orderId).sort();
      // Chosen by its place in the sorted list: ids of one millisecond have no order, and the last
      // one, alone on the second page, has to be a good order.
      const refused = held.get(history[3]!)!;
      refused.currency = 'EUR';
      const gift = credit('wallet');
      const reward = credit('promotions');
      const points = credit('wallet-points');

      // The credits need nothing; the orders wait for the other three histories.
      await finish('seller-orders');
      await finish('ledger');
      expect(await backfill()).toEqual(
        ok({ orders: 0, credits: 4, failedFacts: 0, pages: 3, finished: false }),
      );
      expect(await creditOf(gift.creditId)).not.toBeNull();
      expect(await creditOf(reward.creditId)).not.toBeNull();
      expect(await creditOf(points.creditId)).not.toBeNull();
      expect(await rowOf(history[0]!)).toBeNull();
      await finish('delivery-costs');

      // A failed read moves no cursor.
      failing = true;
      expect((await backfill()).ok).toBe(false);
      failing = false;
      const startedAt = clock.now();
      clock.advance(Temporal.Duration.from({ minutes: 5 }));
      expect(await backfill()).toEqual(
        // Each order twice: for its net revenue, then for the fees of orders recorded without them.
        ok({ orders: 200, credits: 0, failedFacts: 2, pages: 4, finished: true }),
      );
      expect(await rowOf(history[100]!)).toMatchObject({ status: 'counted', netAmount: NET });
      expect(await rowOf(refused.orderId)).toBeNull();
      // Every page had the end fixed by the first try, also after the clock moved on.
      const ends = windows.filter(({ name }) => name === 'orders').map(({ window }) => window.to);
      expect([...new Set(ends.map(String))]).toEqual([String(startedAt), String(clock.now())]);

      const row = await rowOf(history[100]!);
      windows = [];
      reads = [];
      expect(await backfill()).toEqual(
        ok({ orders: 0, credits: 0, failedFacts: 0, pages: 0, finished: true }),
      );
      expect([windows, reads]).toEqual([[], []]);
      expect(await rowOf(history[100]!)).toEqual(row);
    });
  });

  it('answers the system actor only', async () => {
    const orderId = ids.next<'Order'>();
    const run = (execute: (context: CallContext) => Promise<unknown>) =>
      expectSystemOnly(code, execute);
    await run((context) => handle({ orderId }, ids.next<'event'>(), context));
    await run((context) => reconcile(context));
    await run((context) => backfill(context));
    expect(reads).toEqual([]);
  });
});
