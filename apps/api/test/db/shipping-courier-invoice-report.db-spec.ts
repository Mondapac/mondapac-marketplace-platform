import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import type { CourierInvoiceDependencies } from '../../src/modules/shipping/application/shipping-dependencies';
import { ConfirmCourierInvoice } from '../../src/modules/shipping/application/use-cases/confirm-courier-invoice.use-case';
import { CourierInvoiceDeliveriesQuery } from '../../src/modules/shipping/application/use-cases/courier-invoice-deliveries.use-case';
import { CourierInvoicesChangedQuery } from '../../src/modules/shipping/application/use-cases/courier-invoices-changed.use-case';
import { CourierInvoicesForReportQuery } from '../../src/modules/shipping/application/use-cases/courier-invoices-for-report.use-case';
import { DecideCourierInvoiceLines } from '../../src/modules/shipping/application/use-cases/decide-courier-invoice-lines.use-case';
import { DeliveriesChangedQuery } from '../../src/modules/shipping/application/use-cases/deliveries-changed.use-case';
import { DeliveryReportCostsQuery } from '../../src/modules/shipping/application/use-cases/delivery-report-costs.use-case';
import { VoidCourierInvoice } from '../../src/modules/shipping/application/use-cases/void-courier-invoice.use-case';
import { newBooking } from '../../src/modules/shipping/domain/carrier-booking';
import type { CourierInvoiceLine } from '../../src/modules/shipping/domain/courier-invoice';
import { PrismaCarrierBookingRepository } from '../../src/modules/shipping/infrastructure/prisma-carrier-booking.repository';
import { PrismaCourierInvoiceListReader } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice-list.reader';
import { PrismaCourierInvoiceReportReader } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice-report.reader';
import { PrismaCourierInvoiceRepository } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice.repository';
import { PrismaDeliveryChangesReader } from '../../src/modules/shipping/infrastructure/prisma-delivery-changes.reader';
import { PrismaFleetLedgerRepository } from '../../src/modules/shipping/infrastructure/prisma-fleet-ledger.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { FakeStepUp } from '../support/step-up-fakes';
import { expectSystemOnly, openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// What reporting reads of courier invoices (delivery cost report, PR 3.3) on PostgreSQL, as the
// application role, in both Market fixtures: invoices taken through the real Confirm, Accept, Close
// and Void, then read through the queries behind shipping's reporting facade. How the charges of one
// delivery add up is in domain/courier-invoice-cost.spec.ts.

// Months no other spec writes on: the windows below are read whole.
const YEARS: Record<string, number> = { AU: 2041, ZZ: 2043 };
// Never a polled fleet: shipping-carrier-bookings.db-spec.ts lists every open booking of those.
const FLEET = 'doordash_drive' as const;

describe.each(TEST_MARKETS)('courier invoices for reporting in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const minor = (amount: number) => money(BigInt(amount), code === 'AU' ? 'AUD' : 'JPY');
  const { currency } = minor(0);
  const START = Temporal.Instant.from(`${YEARS[code] as number}-03-01T00:00:00Z`);
  const clock = new FixedClock(START);
  const ids = new UuidV7IdGenerator(new FixedClock(START));
  const gate = openGate();
  const system = (target: MarketContext = market) => testCallContext(target, 'system');
  const admin: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
  );
  let db: Persistence;
  let deps: CourierInvoiceDependencies;
  let bookings: PrismaCarrierBookingRepository;
  let ledger: PrismaFleetLedgerRepository;
  let reports: ConstructorParameters<typeof CourierInvoicesForReportQuery>[1];

  beforeAll(() => {
    db = createPersistence();
    bookings = new PrismaCarrierBookingRepository(db.service);
    ledger = new PrismaFleetLedgerRepository(db.service);
    reports = {
      unitOfWork: db.unitOfWork,
      invoiceReports: new PrismaCourierInvoiceReportReader(db.service),
    };
    const stepUp = new FakeStepUp();
    deps = {
      unitOfWork: db.unitOfWork,
      clock,
      ids,
      audit: { record: () => Promise.resolve() },
      outbox: { append: () => Promise.resolve() },
      stepUp: { consume: (context: CallContext, key: string) => stepUp.consume(context, key) },
      invoices: new PrismaCourierInvoiceRepository(db.service),
      invoiceLists: new PrismaCourierInvoiceListReader(db.service),
    } as unknown as CourierInvoiceDependencies;
  });
  afterAll(() => db.close());
  // A day of its own for each test.
  beforeEach(() => clock.advance(Temporal.Duration.from({ hours: 24 })));

  const value = <T>(result: Result<T, unknown>): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const write = async (work: () => Promise<unknown>) =>
    value(await db.unitOfWork.run(market, async () => ok(await work())));
  const book = async (sellerOrderId = ids.next<'SellerOrder'>()) => {
    const booking = newBooking({
      id: ids.next<'CarrierBooking'>(),
      sellerOrderId,
      orderId: ids.next<'Order'>(),
      sellerId: ids.next<'Seller'>(),
      fleet: FLEET,
      carrierReference: `secret-${ids.next()}`,
      carrierStatus: 'created',
      now: START,
    });
    await write(() => bookings.insert(market, booking));
    return { bookingId: booking.id, sellerOrderId };
  };
  /** An open invoice as adding one stores it. */
  const store = async (lineFields: readonly Partial<CourierInvoiceLine>[]) => {
    const lines = lineFields.map((line, index): CourierInvoiceLine => ({
      id: ids.next<'CourierInvoiceLine'>(),
      rowNumber: index + 2,
      courierReference: `ref-${String(index)}`,
      orderReference: null,
      kind: 'delivery',
      billedMinor: 1000n,
      gstMinor: null,
      chargedOn: null,
      result: 'not-found',
      bookingId: null,
      sellerOrderId: null,
      sellerOrderReference: null,
      estimateMinor: line.result === 'matched' ? 1000n : null,
      decision: null,
      decidedAt: null,
      decidedBy: null,
      fileKind: null,
      ...line,
    }));
    const total = lines.reduce((sum, { billedMinor }) => sum + billedMinor, 0n);
    const account = ids.next<'Account'>();
    const id = ids.next<'CourierInvoice'>();
    await write(() =>
      new PrismaCourierInvoiceRepository(db.service).insert(
        market,
        {
          id,
          fleet: FLEET,
          number: `R-${ids.next<string>()}`,
          issuedOn: '2041-02-20',
          status: 'open',
          currency,
          totalMinor: total,
          fileTotalMinor: total,
          estimateMinor: 0n,
          estimatedCount: 0,
          unknownEstimateCount: 0,
          lineCount: lines.length,
          undecidedCount: lines.filter(({ result }) => result !== 'matched').length,
          periodFrom: null,
          periodTo: null,
          amountsIncludedGst: true,
          noGst: false,
          enteredGst: null,
          version: 1,
          createdAt: clock.now(),
          createdBy: account,
          updatedAt: clock.now(),
          updatedBy: account,
          confirmedAt: null,
          confirmedBy: null,
          voidedAt: null,
          voidedBy: null,
          voidReason: null,
        },
        lines,
      ),
    );
    return { id, lines: lines.map((line) => line.id) };
  };
  const decide = async (invoiceId: string, action: string, lineIds: readonly string[]) =>
    value(
      await new DecideCourierInvoiceLines(gate, deps).execute(admin, {
        action,
        ids: lineIds,
        invoiceId,
      }),
    ).version;
  const confirm = async (invoiceId: string, version: number) =>
    value(await new ConfirmCourierInvoice(gate, deps).execute(admin, { invoiceId, version }))
      .version;
  const cancel = async (invoiceId: string, version: number) =>
    value(
      await new VoidCourierInvoice(gate, deps).execute(admin, {
        invoiceId,
        version,
        reason: 'Sent twice',
      }),
    );

  const costs = async (
    sellerOrderIds: readonly Id<'SellerOrder'>[],
    target: MarketContext = market,
  ) =>
    value(
      await new DeliveryReportCostsQuery(gate, { ...reports, bookings, ledger }).execute(
        system(target),
        { sellerOrderIds },
      ),
    );
  const invoices = async (invoiceIds: readonly string[], target: MarketContext = market) =>
    value(
      await new CourierInvoicesForReportQuery(gate, reports).execute(system(target), {
        invoiceIds,
      }),
    );
  const deliveries = async (
    invoiceId: string,
    after: string | null = null,
    limit = 500,
    target: MarketContext = market,
  ) =>
    value(
      await new CourierInvoiceDeliveriesQuery(gate, reports).execute(system(target), {
        invoiceId,
        after,
        limit,
      }),
    );
  /** What changed at the clock's instant. */
  const now = () => ({ from: clock.now(), to: clock.now().add({ seconds: 1 }) });
  const changed = async (
    after: string | null = null,
    limit = 100,
    target: MarketContext = market,
  ) =>
    value(
      await new CourierInvoicesChangedQuery(gate, reports).execute(system(target), {
        window: now(),
        after,
        limit,
      }),
    );
  const changedDeliveries = async () =>
    value(
      await new DeliveriesChangedQuery(gate, {
        unitOfWork: db.unitOfWork,
        changes: new PrismaDeliveryChangesReader(db.service),
      }).execute(system(), { window: now(), after: null, limit: 500 }),
    ).items;

  it("answers an invoice's GST: the sum of its lines, what an admin entered, or unknown", async () => {
    const confirmedOf = async (gst: readonly (bigint | null)[]) => {
      const invoice = await store(
        gst.map((gstMinor) => ({ result: 'not-found' as const, billedMinor: 1100n, gstMinor })),
      );
      const version = await decide(invoice.id, 'dispute', invoice.lines);
      await confirm(invoice.id, version);
      return invoice.id;
    };
    const taxOf = async (id: string) => (await invoices([id]))[0]?.billed;
    const stated = await confirmedOf([100n, 0n]);
    expect(await taxOf(stated)).toEqual({ amount: minor(2200), tax: minor(100) });
    expect(await taxOf(await confirmedOf([0n]))).toEqual({ amount: minor(1100), tax: minor(0) });
    const unknown = await confirmedOf([100n, null]);
    expect(await taxOf(unknown)).toEqual({ amount: minor(2200), tax: null });
    // Entered from the paper: it stands for the whole invoice, never on top of the lines.
    await write(() =>
      db.service.tx(market).shippingCourierInvoice.updateMany({
        where: { marketId: market.marketId, id: unknown },
        data: {
          gstEnteredMinor: 200n,
          gstEnteredAt: new Date(clock.now().epochMilliseconds),
          gstEnteredBy: ids.next<'Account'>(),
          gstEnteredReason: 'On the paper invoice',
        },
      }),
    );
    expect(await taxOf(unknown)).toEqual({ amount: minor(2200), tax: minor(200) });
  });

  it('follows the charges of a delivery through Confirm, a settled dispute and Void', async () => {
    const a = await book();
    const b = await book();
    // The fleet reported the waiting fee itself before it billed it.
    await write(() =>
      ledger.recordFee(market, {
        id: ids.next<'FleetFee'>(),
        fleet: FLEET,
        sellerOrderId: a.sellerOrderId,
        reason: 'waiting',
        amount: minor(150),
        externalRef: ids.next(),
        occurredAt: START,
        recordedAt: START,
      }),
    );
    const invoice = await store([
      { result: 'price-different', billedMinor: 1300n, gstMinor: 118n, ...a },
      { result: 'extra-charge', kind: 'waiting', billedMinor: 200n, ...a },
      { result: 'extra-charge', kind: 'adjustment', billedMinor: -50n, ...a },
      { result: 'extra-charge', kind: 'return', billedMinor: 900n, ...b },
      { result: 'not-found', billedMinor: 700n },
    ]);
    const [price, waiting, back, returned, lost] = invoice.lines as string[] as [
      string,
      string,
      string,
      string,
      string,
    ];
    const both = [a.sellerOrderId, b.sellerOrderId];
    await decide(invoice.id, 'accept', [price, waiting, back]);
    const decided = await decide(invoice.id, 'dispute', [returned, lost]);

    // Open: nothing of it counts, and reporting does not know it.
    const booking = { fleet: FLEET, progress: 'booked' };
    const estimate = { booking, fallback: null, fees: minor(150), invoiced: null, charged: null };
    expect(await costs(both)).toEqual(
      new Map<string, unknown>([
        [a.sellerOrderId, estimate],
        [b.sellerOrderId, { ...estimate, fees: null }],
      ]),
    );
    expect(await invoices([invoice.id])).toEqual([]);
    expect(await deliveries(invoice.id)).toEqual({ items: [], next: null });
    expect(await changed()).toEqual({ items: [], next: null });

    clock.advance(Temporal.Duration.from({ hours: 1 }));
    const confirmed = await confirm(invoice.id, decided);
    const none = { charges: 0, amount: minor(0) };
    // Whole objects: no reference, number or word of the file can be in them.
    expect(await costs(both)).toEqual(
      new Map([
        [
          a.sellerOrderId,
          {
            booking,
            fallback: null,
            fees: minor(200),
            charged: null,
            invoiced: {
              price: minor(1300),
              cancelBilled: false,
              other: minor(-50),
              disputed: none,
            },
          },
        ],
        [
          b.sellerOrderId,
          {
            booking,
            fallback: null,
            fees: null,
            charged: null,
            invoiced: {
              price: null,
              cancelBilled: false,
              other: minor(0),
              disputed: { charges: 1, amount: minor(900) },
            },
          },
        ],
      ]),
    );
    const report = {
      invoiceId: invoice.id,
      fleet: FLEET,
      issuedOn: '2041-02-20',
      unplaced: { charges: 1, amount: minor(700) },
      // One line states its GST, the others do not: the whole is not known, never 1.18.
      billed: { amount: minor(3050), tax: null },
    };
    expect(await invoices([invoice.id, ids.next()])).toEqual([report]);
    expect((await changed()).items).toEqual([invoice.id]);
    expect(await changedDeliveries()).toEqual([...both].sort());

    clock.advance(Temporal.Duration.from({ hours: 1 }));
    await decide(invoice.id, 'accept', [returned]);
    const settled = await decide(invoice.id, 'close', [lost]);
    expect(settled).toBeGreaterThan(confirmed);
    expect((await costs(both)).get(b.sellerOrderId)).toMatchObject({
      fees: minor(900),
      invoiced: { disputed: none },
    });
    expect(await invoices([invoice.id])).toEqual([{ ...report, unplaced: none }]);
    expect((await changed()).items).toEqual([invoice.id]);

    clock.advance(Temporal.Duration.from({ hours: 1 }));
    await cancel(invoice.id, settled);
    expect((await costs(both)).get(a.sellerOrderId)).toEqual(estimate);
    // Still known, so that its deliveries go back to their estimate.
    expect(await invoices([invoice.id])).toEqual([
      { ...report, unplaced: none, billed: { amount: minor(0), tax: minor(0) } },
    ]);
    expect((await deliveries(invoice.id)).items).toEqual([...both].sort());
    expect((await changed()).items).toEqual([invoice.id]);
    expect(await changedDeliveries()).toEqual([...both].sort());
  });

  it("adds a replaced courier's bill to the same order, and keeps it apart from the last one's", async () => {
    const first = await book();
    await write(() => bookings.supersede(market, first.bookingId, START));
    const second = await book(first.sellerOrderId);
    const invoice = await store([
      { result: 'extra-charge', billedMinor: 800n, ...first },
      { result: 'extra-charge', kind: 'cancel', billedMinor: 300n, ...first },
      { result: 'matched', ...second },
    ]);
    await confirm(invoice.id, await decide(invoice.id, 'accept', invoice.lines.slice(0, 2)));
    expect((await costs([first.sellerOrderId])).get(first.sellerOrderId)).toMatchObject({
      fees: minor(300),
      invoiced: { price: minor(1000), cancelBilled: false, other: minor(800) },
    });
    expect((await deliveries(invoice.id)).items).toEqual([first.sellerOrderId]);
  });

  it('pages the deliveries and the changed invoices by id, and never tells another Market', async () => {
    const booked = [await book(), await book(), await book()];
    const orders = booked.map(({ sellerOrderId }) => sellerOrderId).sort();
    const one = await store(booked.map((line) => ({ result: 'matched', ...line }) as const));
    const two = await store([{ result: 'matched', ...(await book()) }]);
    for (const { id } of [one, two]) await confirm(id, 1);
    expect(await deliveries(one.id, null, 2)).toEqual({
      items: orders.slice(0, 2),
      next: orders[1],
    });
    expect(await deliveries(one.id, orders[1], 2)).toEqual({ items: orders.slice(2), next: null });
    const [low, high] = [one.id, two.id].sort();
    expect(await changed(null, 1)).toEqual({ items: [low], next: low });
    expect(await changed(low, 1)).toEqual({ items: [high], next: null });

    expect(await invoices([one.id], other)).toEqual([]);
    expect((await deliveries(one.id, null, 500, other)).items).toEqual([]);
    expect((await changed(null, 100, other)).items).toEqual([]);
    expect((await costs(orders, other)).size).toBe(0);
  });

  it('checks each request whole and admits only the system actor', async () => {
    const list = new CourierInvoicesForReportQuery(gate, reports);
    const lines = new CourierInvoiceDeliveriesQuery(gate, reports);
    const changes = new CourierInvoicesChangedQuery(gate, reports);
    const good = { invoiceId: ids.next(), after: null, limit: 1 };
    const window = now();
    const refused = [
      list.execute(system(), { invoiceIds: null }),
      list.execute(system(), { invoiceIds: ['nope'] }),
      list.execute(system(), { invoiceIds: Array.from({ length: 101 }, () => ids.next()) }),
      lines.execute(system(), { ...good, invoiceId: 'nope' }),
      lines.execute(system(), { ...good, after: 'nope' }),
      lines.execute(system(), { ...good, limit: 501 }),
      changes.execute(system(), { window, after: null, limit: 101 }),
      changes.execute(system(), { window, after: null, limit: 0 }),
      changes.execute(system(), {
        window: { from: window.to, to: window.from },
        after: null,
        limit: 1,
      }),
    ];
    for (const result of await Promise.all(refused)) {
      expect(result).toEqual({ ok: false, error: { code: 'validation.failed' } });
    }
    expect(await invoices([])).toEqual([]);
    await expectSystemOnly(code, (context) => list.execute(context, { invoiceIds: [] }));
    await expectSystemOnly(code, (context) => lines.execute(context, good));
    await expectSystemOnly(code, (context) =>
      changes.execute(context, { window, after: null, limit: 1 }),
    );
  });
});
