import type { ImportFileParser } from '@mondapac/platform-import';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { CourierDeliveryFactsQuery } from '../../src/modules/ordering/application/use-cases/courier-delivery-facts.use-case';
import type { OrderState } from '../../src/modules/ordering/domain/order';
import { PrismaCourierDeliveryFactsReader } from '../../src/modules/ordering/infrastructure/prisma-courier-delivery-facts.reader';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { OrderingCourierInvoiceFacadeImplementation } from '../../src/modules/ordering/presentation/ordering-courier-invoice.facade';
import type { CourierInvoiceDependencies } from '../../src/modules/shipping/application/shipping-dependencies';
import { AddCourierInvoice } from '../../src/modules/shipping/application/use-cases/add-courier-invoice.use-case';
import { SHIPPING_AUDIT_ACTIONS } from '../../src/modules/shipping/domain/audit';
import { newBooking } from '../../src/modules/shipping/domain/carrier-booking';
import type { FleetCode } from '../../src/modules/shipping/domain/fleet';
import { OrderingInvoiceOrderFacts } from '../../src/modules/shipping/infrastructure/ordering-invoice-order-facts';
import { PrismaCarrierBookingRepository } from '../../src/modules/shipping/infrastructure/prisma-carrier-booking.repository';
import { PrismaCourierInvoiceLayoutRepository } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice-layout.repository';
import { PrismaCourierInvoiceRepository } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice.repository';
import { PrismaFleetLedgerRepository } from '../../src/modules/shipping/infrastructure/prisma-fleet-ledger.repository';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
import { testReference } from '../support/ordering-fakes';
import { ListRegistry, ScriptedFleet } from '../support/shipping-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Adding a courier's invoice on PostgreSQL, as the application role, in both Market fixtures: the
// CSV file, the mapping, ordering's real query for references and quotes, the check of every line,
// what is stored, the charge another invoice holds, two invoices added at once, the remembered
// mapping, the audit row, and that nothing of another Market is ever matched.

const NOW = Temporal.Instant.from('2026-12-24T02:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const FLEET = 'uber_direct';
// Never a polled fleet: shipping-carrier-bookings.db-spec.ts lists every open booking of those.
const OTHER_FLEET = 'doordash_drive' as const;
const HEADER = 'Delivery ID,Order,Type,Fee,Day';
const MAPPING = {
  columns: { amount: 3, courierReference: 0, orderReference: 1, kind: 2, date: 4, gst: null },
  dateFormat: 'dmy',
  amountsIncludeGst: true,
  noGst: false,
  kindWords: [
    { word: 'trip', kind: 'delivery' },
    { word: 'waiting', kind: 'waiting' },
  ],
};

interface LineRow {
  readonly row_number: number;
  readonly result: string;
  readonly estimate_minor: string | null;
  readonly seller_order_reference: string | null;
  readonly booking_id: string | null;
  readonly counts: boolean;
  readonly decision: string | null;
}

describe.each(TEST_MARKETS)('adding a courier invoice in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let add: AddCourierInvoice;
  let bookings: PrismaCarrierBookingRepository;
  let ledger: PrismaFleetLedgerRepository;
  let orders: PrismaOrderRepository;

  const currencyOf = (m: MarketContext) => (m.marketId === 'AU' ? 'AUD' : 'JPY');
  /** Minor units as the fleet of this Market writes them: 13.40 or 1340. */
  const text = (minor: number) => (code === 'AU' ? (minor / 100).toFixed(2) : String(minor));
  const adminOf = (m: MarketContext): CallContext =>
    testCallContext(
      m,
      testAuthenticatedActor(m, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'courier-invoice-db',
    );

  beforeAll(async () => {
    db = createPersistence();
    bookings = new PrismaCarrierBookingRepository(db.service);
    ledger = new PrismaFleetLedgerRepository(db.service);
    orders = new PrismaOrderRepository(db.service);
    const catalogue = new AuditActionCatalogue();
    catalogue.register('shipping', SHIPPING_AUDIT_ACTIONS);
    catalogue.seal();
    const audit = PersistenceModule.auditWriterFor('shipping').useFactory(
      catalogue,
      ids,
      { now: () => Temporal.Now.instant() },
      NO_PERMISSION_KEYS,
    ) as AuditWriter;
    const facts = new CourierDeliveryFactsQuery(gate, {
      unitOfWork: db.unitOfWork,
      courierFacts: new PrismaCourierDeliveryFactsReader(db.service),
    });
    add = new AddCourierInvoice(gate, {
      unitOfWork: db.unitOfWork,
      clock: new FixedClock(NOW),
      ids,
      audit,
      policy: {
        currency: currencyOf,
        timeZone: () => 'Australia/Brisbane',
      },
      fleets: new ListRegistry([new ScriptedFleet(FLEET, null)]),
      invoices: new PrismaCourierInvoiceRepository(db.service),
      invoiceLayouts: new PrismaCourierInvoiceLayoutRepository(db.service),
      orderFacts: new OrderingInvoiceOrderFacts(
        new OrderingCourierInvoiceFacadeImplementation(facts),
      ),
      invoiceFileParser: { format: 'xlsx', sniff: () => false } as unknown as ImportFileParser,
    } as unknown as CourierInvoiceDependencies);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const write = async (m: MarketContext, work: () => Promise<unknown>) => {
    const done = await db.unitOfWork.run(m, async () => ok(await work()));
    if (!done.ok) throw new Error('unit failed');
  };

  /** A paid order with one part per quote (null: no quote was kept). */
  const order = async (
    quotes: readonly ({ fleet: FleetCode; price: number } | null)[],
    m: MarketContext = market,
  ) => {
    const currency = currencyOf(m);
    const feeOf = (quote: { price: number } | null) =>
      quote === null ? 0n : BigInt(quote.price + 100);
    const orderId = ids.next<'Order'>();
    const reference = testReference();
    const sellerOrders = quotes.map((quote, index) => ({
      id: ids.next<'SellerOrder'>(),
      sellerId: ids.next<'Seller'>(),
      position: index + 1,
      subtotal: 1000n,
      // What the buyer paid: the fleet's price and the platform's margin of 100.
      shipping: feeOf(quote),
      discount: 0n,
      shippingDiscount: 0n,
      freeDeliveryReason: null,
      shippingTaxRateBps: null,
      shippingTax: null,
      shippingTaxInclusive: null,
      sellerRegistered: null,
      registrationPeriodId: null,
      total: 1000n + feeOf(quote),
      fulfilment: 'to-ship' as const,
      carrier: null,
      trackingRef: null,
      shippedAt: null,
      deliveredAt: null,
      inventoryRecordedAt: null,
      cancelledAt: null,
      ledgerState: 'not-applicable' as const,
      deliveryMethod: 'instant' as const,
      deliveryWindow: null,
      readyAt: null,
      readyPrepMinutes: null,
      acceptedAt: NOW,
      acceptBy: null,
      acceptTargetAt: null,
      readyDeadlineAt: null,
      collectDeadlineAt: null,
      cancelKind: null,
      rejectReason: null,
      deliveryAttention: null,
      buyerFirst: null,
      deliveryQuote:
        quote === null
          ? null
          : {
              quoteId: ids.next<'DeliveryQuote'>(),
              fleet: quote.fleet,
              quoteAmount: BigInt(quote.price),
              marginAmount: 100n,
              parcel: null,
              quotedAt: NOW,
              expiresAt: NOW.add({ minutes: 10 }),
            },
    }));
    const state: OrderState = {
      id: orderId,
      reference,
      marketId: m.marketId,
      accountId: ids.next<'Account'>(),
      status: 'confirmed',
      cancelReason: null,
      paymentState: 'captured',
      total: money(
        sellerOrders.reduce((sum, part) => sum + part.total, 0n),
        currency,
      ),
      reservationId: ids.next<'Reservation'>(),
      stripeIdempotencyKey: `checkout-${orderId}`,
      stripePaymentIntentId: `pi_${orderId.replaceAll('-', '')}`,
      paymentExpiresAt: NOW.add({ minutes: 30 }),
      createdAt: NOW,
      confirmedAt: NOW,
      cancelledAt: null,
      version: 1,
      taxStrategyId: null,
      platformRegistered: null,
      platformRegistrationPeriodId: null,
      shipToSealed: null,
      sellerOrders,
      lines: sellerOrders.map((part) => ({
        id: ids.next<'OrderLine'>(),
        sellerOrderId: part.id,
        offerId: ids.next<'Offer'>(),
        variantId: ids.next<'Variant'>(),
        quantity: 1,
        unitPrice: money(1000n, currency),
        lineAmount: 1000n,
        discountAmount: 0n,
        discountSellerShare: 0n,
        discountPlatformShare: 0n,
        taxInclusive: true,
        reservationLineId: ids.next<'ReservationLine'>(),
        commissionRateBps: 1500,
        commissionRateReason: 'standard' as const,
        exclusiveSeller: false,
        taxRateBps: null,
        taxAmount: null,
        taxCategoryCode: null,
      })),
    };
    await write(m, () => orders.insert(m, state));
    return {
      parts: sellerOrders.map((part) => part.id),
      reference: `MP-${reference.slice(0, 4)}-${reference.slice(4)}`,
    };
  };

  const book = async (
    sellerOrderId: Id<'SellerOrder'>,
    fleet: FleetCode = FLEET,
    m: MarketContext = market,
  ) => {
    const booking = newBooking({
      id: ids.next<'CarrierBooking'>(),
      sellerOrderId,
      orderId: ids.next<'Order'>(),
      sellerId: ids.next<'Seller'>(),
      fleet,
      carrierReference: `del_${ids.next<string>()}`,
      carrierStatus: 'SCHEDULED',
      now: NOW,
    });
    await write(m, () => bookings.insert(m, booking));
    return booking;
  };
  /** A delivery of the fleet with a quote of 1340. */
  const delivery = async (price = 1340) => {
    const { parts, reference } = await order([{ fleet: FLEET, price }]);
    return { ...(await book(parts[0]!)), reference };
  };

  type Row = readonly [string, string, string, number, string];
  const file = (rows: readonly Row[]) =>
    Buffer.from(
      [HEADER, ...rows.map(([a, b, c, minor, day]) => [a, b, c, text(minor), day].join(','))].join(
        '\r\n',
      ),
    ).toString('base64');
  const input = (rows: readonly Row[], fields: object = {}) => ({
    fleet: FLEET,
    number: `INV-${ids.next<string>()}`,
    issuedOn: '2026-12-20',
    totalMinor: String(rows.reduce((sum, row) => sum + row[3], 0)),
    data: file(rows),
    mapping: MAPPING,
    ...fields,
  });
  const added = async (rows: readonly Row[], fields: object = {}) => {
    const result = await add.execute(adminOf(market), input(rows, fields));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const linesOf = async (invoiceId: string) =>
    (
      await sql.query<LineRow>(
        `SELECT row_number, result, estimate_minor, seller_order_reference, booking_id, counts, decision
           FROM shipping.courier_invoice_lines WHERE invoice_id = $1 ORDER BY row_number`,
        [invoiceId],
      )
    ).rows;
  const resultsOf = async (invoiceId: string) =>
    (await linesOf(invoiceId)).map((line) => line.result);

  it('checks every line and stores the invoice with its sums, open for decisions', async () => {
    const [first, second] = [await delivery(1340), await delivery(900)];
    const rows: Row[] = [
      [first.carrierReference, '', 'Trip', 1340, '03/12/2026'],
      [first.carrierReference, '', 'Waiting', 260, '03/12/2026'],
      ['unknown', second.reference, 'Trip', 950, '01/12/2026'],
      ['nobody', '', 'Trip', 700, '02/12/2026'],
      [first.carrierReference, '', 'Trip', 1340, '04/12/2026'],
    ];
    const answer = await added(rows, { totalMinor: '4600' });
    expect(answer).toMatchObject({ lineCount: 5, undecidedCount: 4, skipped: [] });
    expect(await linesOf(answer.id)).toEqual([
      expect.objectContaining({
        row_number: 2,
        result: 'matched',
        estimate_minor: '1340',
        booking_id: first.id,
        seller_order_reference: `${first.reference}-1`,
        counts: false,
        decision: null,
      }),
      expect.objectContaining({ result: 'extra-charge', estimate_minor: null }),
      expect.objectContaining({
        result: 'price-different',
        estimate_minor: '900',
        booking_id: second.id,
      }),
      expect.objectContaining({
        result: 'not-found',
        booking_id: null,
        seller_order_reference: null,
      }),
      expect.objectContaining({ result: 'already-billed', booking_id: first.id }),
    ]);
    const { rows: stored } = await sql.query<Record<string, unknown>>(
      `SELECT market_id, status, currency, total_minor, file_total_minor, estimate_minor,
              difference_minor, estimated_count, unknown_estimate_count, line_count, undecided_count,
              period_from::text, period_to::text, issued_on::text, version
         FROM shipping.courier_invoices WHERE id = $1`,
      [answer.id],
    );
    expect(stored).toEqual([
      {
        market_id: market.marketId,
        status: 'open',
        currency: currencyOf(market),
        total_minor: '4600',
        file_total_minor: '4590',
        estimate_minor: '2240',
        difference_minor: '2360',
        estimated_count: 2,
        unknown_estimate_count: 0,
        line_count: 5,
        undecided_count: 4,
        period_from: '2026-12-01',
        period_to: '2026-12-04',
        issued_on: '2026-12-20',
        version: 1,
      },
    ]);
  });

  it('compares with the price of the fleet that took over, and calls the first fleet extra', async () => {
    const { parts } = await order([{ fleet: OTHER_FLEET, price: 1000 }]);
    const taken = await book(parts[0]!);
    const minor = (amount: bigint) => money(amount, currencyOf(market));
    await write(market, () =>
      ledger.recordFallback(market, {
        sellerOrderId: parts[0]!,
        chargedFleet: OTHER_FLEET,
        bookedFleet: FLEET,
        chargedQuote: minor(1000n),
        bookedPrice: minor(1450n),
        difference: minor(450n),
        capMinor: 300,
        overCap: true,
        recordedAt: NOW,
      }),
    );
    const replaced = await delivery();
    await write(market, () => bookings.supersede(market, replaced.id, NOW));
    const unknown = await order([null]);
    const noQuote = await book(unknown.parts[0]!);
    const answer = await added([
      [taken.carrierReference, '', 'Trip', 1450, '03/12/2026'],
      [replaced.carrierReference, '', 'Trip', 1340, '03/12/2026'],
      [noQuote.carrierReference, '', 'Trip', 1340, '03/12/2026'],
    ]);
    const lines = await linesOf(answer.id);
    expect(lines.map((line) => [line.result, line.estimate_minor])).toEqual([
      ['matched', '1450'],
      ['extra-charge', null],
      ['price-different', null],
    ]);
  });

  it('takes an order reference only when it means one delivery of this fleet', async () => {
    const both = await order([
      { fleet: FLEET, price: 500 },
      { fleet: FLEET, price: 600 },
    ]);
    await book(both.parts[0]!);
    await book(both.parts[1]!);
    const shared = await order([
      { fleet: FLEET, price: 500 },
      { fleet: OTHER_FLEET, price: 600 },
    ]);
    await book(shared.parts[0]!);
    await book(shared.parts[1]!, OTHER_FLEET);
    const answer = await added([
      ['', both.reference, 'Trip', 500, '03/12/2026'],
      ['', `${both.reference}-2`, 'Trip', 600, '03/12/2026'],
      ['', shared.reference, 'Trip', 500, '03/12/2026'],
      ['', `${shared.reference}-2`, 'Trip', 600, '03/12/2026'],
    ]);
    expect(await resultsOf(answer.id)).toEqual(['not-found', 'matched', 'matched', 'not-found']);
  });

  it('never matches a delivery of another Market', async () => {
    const { parts, reference } = await order([{ fleet: FLEET, price: 1340 }], other);
    const elsewhere = await book(parts[0]!, FLEET, other);
    const answer = await added([
      [elsewhere.carrierReference, reference, 'Trip', 1340, '03/12/2026'],
      ['', parts[0]!, 'Trip', 1340, '03/12/2026'],
    ]);
    expect(await resultsOf(answer.id)).toEqual(['not-found', 'not-found']);
  });

  it('knows a charge another invoice holds until that invoice is voided', async () => {
    const booking = await delivery();
    const rows: Row[] = [[booking.carrierReference, '', 'Trip', 1340, '03/12/2026']];
    const first = await added(rows);
    expect(await resultsOf((await added(rows)).id)).toEqual(['already-billed']);
    // The use case that voids has its own spec: the owner's connection stands in for it here.
    await owner.query(
      `UPDATE shipping.courier_invoices
          SET status = 'voided', voided_at = now(), voided_by = created_by, void_reason = 'test'
        WHERE id = ANY(
         SELECT invoice_id FROM shipping.courier_invoice_lines WHERE booking_id = $1)`,
      [booking.id],
    );
    expect(first.undecidedCount).toBe(0);
    expect(await resultsOf((await added(rows)).id)).toEqual(['matched']);
  });

  it('gives one charge to one of two invoices added at the same time', async () => {
    const booking = await delivery();
    const rows: Row[] = [[booking.carrierReference, '', 'Trip', 1340, '03/12/2026']];
    const both = await Promise.all([added(rows), added(rows)]);
    const results = await Promise.all(both.map(({ id }) => resultsOf(id)));
    expect(results.flat().sort()).toEqual(['already-billed', 'matched']);
  });

  it('refuses a number the fleet used, whatever its case, and a wildcard is only a letter', async () => {
    const rows: Row[] = [['x', '', 'Trip', 100, '03/12/2026']];
    const number = `inv_${ids.next<string>()}`;
    await added(rows, { number });
    expect(
      await add.execute(adminOf(market), input(rows, { number: ` ${number.toUpperCase()} ` })),
    ).toEqual({ ok: false, error: { code: 'shipping.courier-invoice-number-taken' } });
    await added(rows, { number: number.replace('_', 'X') });
    await added(rows, { number: number.replace(/.$/, '_') });
  });

  it('remembers the mapping with the words of earlier files, and audits counts only', async () => {
    const rows: Row[] = [['x', '', 'Trip', 100, '03/12/2026']];
    await added(rows);
    const second = await added(rows, {
      mapping: { ...MAPPING, kindWords: [{ word: 'trip', kind: 'delivery' }] },
    });
    const layouts = new PrismaCourierInvoiceLayoutRepository(db.service);
    const kept = await db.unitOfWork.run(market, async () =>
      ok(await layouts.ofFleet(market, FLEET)),
    );
    expect(kept).toMatchObject({ ok: true, value: [{ mapping: MAPPING }] });
    const { rows: audit } = await sql.query<{ action: string; after: unknown }>(
      `SELECT action, after FROM platform.audit_log WHERE market_id = $1 AND target_id = $2`,
      [market.marketId, second.id],
    );
    expect(audit).toEqual([
      {
        action: 'shipping.courier-invoice.added',
        after: { fleet: 'uber-direct', lineCount: 1, undecidedCount: 1, noGst: false },
      },
    ]);
  });

  it('keeps what the file says about GST: a figure, nothing, or no GST at all', async () => {
    const rows: Row[] = [['x', '', 'Trip', 1100, '03/12/2026']];
    const gstOf = async (id: string) =>
      (
        await sql.query<Record<string, unknown>>(
          `SELECT i.amounts_included_gst, i.no_gst, l.billed_minor, l.gst_minor
             FROM shipping.courier_invoices i JOIN shipping.courier_invoice_lines l
               ON l.market_id = i.market_id AND l.invoice_id = i.id WHERE i.id = $1`,
          [id],
        )
      ).rows;
    const included = await added(rows);
    expect(await gstOf(included.id)).toEqual([
      { amounts_included_gst: true, no_gst: false, billed_minor: '1100', gst_minor: null },
    ]);
    const none = await added(rows, {
      mapping: { ...MAPPING, amountsIncludeGst: false, noGst: true },
    });
    expect(await gstOf(none.id)).toEqual([
      { amounts_included_gst: false, no_gst: true, billed_minor: '1100', gst_minor: '0' },
    ]);
  });

  it('stores a file of 5,000 lines within its unit', async () => {
    const booking = await delivery();
    const rows = Array.from({ length: 5000 }, (_, n): Row => [
      n === 0 ? booking.carrierReference : `r${String(n)}`,
      '',
      'Trip',
      10,
      '03/12/2026',
    ]);
    expect(await added(rows)).toMatchObject({ lineCount: 5000, undecidedCount: 5000 });
  });
});
