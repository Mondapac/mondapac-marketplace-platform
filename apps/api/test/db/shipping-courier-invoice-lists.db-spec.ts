import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import type { CourierInvoiceDependencies } from '../../src/modules/shipping/application/shipping-dependencies';
import { ExportCourierInvoiceLines } from '../../src/modules/shipping/application/use-cases/export-courier-invoice-lines.use-case';
import { ExportCourierInvoices } from '../../src/modules/shipping/application/use-cases/export-courier-invoices.use-case';
import { ListCourierInvoiceLines } from '../../src/modules/shipping/application/use-cases/list-courier-invoice-lines.use-case';
import { ListCourierInvoices } from '../../src/modules/shipping/application/use-cases/list-courier-invoices.use-case';
import { ViewCourierInvoice } from '../../src/modules/shipping/application/use-cases/view-courier-invoice.use-case';
import { newBooking } from '../../src/modules/shipping/domain/carrier-booking';
import type {
  CourierInvoice,
  CourierInvoiceLine,
} from '../../src/modules/shipping/domain/courier-invoice';
import { PrismaCarrierBookingRepository } from '../../src/modules/shipping/infrastructure/prisma-carrier-booking.repository';
import { PrismaCourierInvoiceListReader } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice-list.reader';
import { PrismaCourierInvoiceRepository } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import type { ExportFile } from '../../src/platform/list-export';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The courier invoice lists on PostgreSQL, as the application role, in both Market fixtures: the
// tabs, the search, the filters, the sorts, both ways of paging, the header of the check page with
// the deliveries no invoice bills, the exports, and that nothing of another Market shows. Other
// files write invoices into the same database, so each test searches by its own invoice numbers.

const NOW = Temporal.Instant.from('2026-12-24T02:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('courier invoice lists in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  const currencyOf = (m: MarketContext) => (m.marketId === 'AU' ? 'AUD' : 'JPY');
  /** An amount as an export writes it. */
  const text = (minor: number) => (code === 'AU' ? (minor / 100).toFixed(2) : String(minor));
  let db: Persistence;
  let deps: CourierInvoiceDependencies;
  let admin: CallContext;

  beforeAll(() => {
    db = createPersistence();
    deps = {
      unitOfWork: db.unitOfWork,
      clock: new FixedClock(NOW),
      policy: { currency: currencyOf, timeZone: () => 'Australia/Brisbane' },
      // Zoom2u and the test fleet are registered; the test fleet is on in the first Market only.
      fleets: {
        get: (fleet: string) =>
          fleet === 'zoom2u'
            ? { capabilities: () => null }
            : fleet === 'fake_test'
              ? { capabilities: (m: MarketContext) => (m.marketId === 'AU' ? {} : null) }
              : undefined,
      },
      invoiceLists: new PrismaCourierInvoiceListReader(db.service),
    } as unknown as CourierInvoiceDependencies;
    admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
  });
  afterAll(() => db.close());

  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const value = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const list = async (query: object) =>
    value(await new ListCourierInvoices(gate, deps).execute(admin, { ...query }));
  const lines = async (invoiceId: string, query: object = {}) =>
    value(
      await new ListCourierInvoiceLines(gate, deps).execute(admin, {
        invoiceId,
        query: { ...query },
      }),
    );
  const textOf = async (file: ExportFile) => {
    let out = '';
    for await (const chunk of file.chunks) out += String(chunk);
    return out.replace('\ufeff', '').trimEnd().split('\r\n');
  };

  const invoices = () => new PrismaCourierInvoiceRepository(db.service);
  const write = async (m: MarketContext, work: () => Promise<unknown>) =>
    value(await db.unitOfWork.run(m, async () => ok(await work())));

  type LineFields = Partial<CourierInvoiceLine>;
  const store = async (
    fields: Partial<CourierInvoice> = {},
    lineFields: readonly LineFields[] = [{}],
    m: MarketContext = market,
  ) => {
    const undecided = lineFields.filter(
      (line) => (line.result ?? 'not-found') !== 'matched' && !line.decision,
    ).length;
    const invoice: CourierInvoice = {
      id: ids.next<'CourierInvoice'>(),
      fleet: 'zoom2u',
      number: `L-${ids.next<string>()}`,
      issuedOn: '2026-12-20',
      status: 'open',
      currency: currencyOf(m),
      totalMinor: 1000n,
      fileTotalMinor: 1000n,
      estimateMinor: 1000n,
      estimatedCount: 0,
      unknownEstimateCount: 0,
      lineCount: lineFields.length,
      undecidedCount: undecided,
      periodFrom: null,
      periodTo: null,
      amountsIncludedGst: true,
      noGst: false,
      enteredGst: null,
      version: 1,
      createdAt: NOW,
      createdBy: ids.next<'Account'>(),
      updatedAt: NOW,
      updatedBy: ids.next<'Account'>(),
      confirmedAt: null,
      confirmedBy: null,
      ...(fields.status === 'voided'
        ? { voidedAt: NOW, voidedBy: ids.next<'Account'>(), voidReason: 'Sent twice' }
        : { voidedAt: null, voidedBy: null, voidReason: null }),
      ...fields,
    };
    const stored = lineFields.map((line, index): CourierInvoiceLine => ({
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
      estimateMinor: null,
      decision: null,
      decidedAt: line.decision ? NOW : null,
      decidedBy: line.decision ? ids.next<'Account'>() : null,
      fileKind: null,
      ...line,
    }));
    await write(m, () => invoices().insert(m, invoice, stored));
    return { invoice, lines: stored };
  };
  const book = async (at: string, m: MarketContext = market) => {
    const booking = newBooking({
      id: ids.next<'CarrierBooking'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      orderId: ids.next<'Order'>(),
      sellerId: ids.next<'Seller'>(),
      fleet: 'doordash_drive',
      carrierReference: ids.next(),
      carrierStatus: 'created',
      now: Temporal.Instant.from(at),
    });
    await write(m, () => new PrismaCarrierBookingRepository(db.service).insert(m, booking));
    return booking;
  };

  it('lists by tab, search, filter and sort, with the count of each tab', async () => {
    const tag = ids.next<string>().slice(-12);
    const first = await store({ number: `A_${tag}`, issuedOn: '2026-11-01', totalMinor: 1200n });
    const second = await store({ number: `B_${tag}`, issuedOn: '2026-12-01', totalMinor: 900n });
    const third = await store({
      number: `C_${tag}`,
      issuedOn: '2026-12-10',
      status: 'voided',
      fleet: 'auspost',
    });
    await store({ number: `D_${tag}` }, [{}], other);
    const numbers = async (query: object) =>
      (await list({ q: `_${tag.toUpperCase()}`, ...query })).items.map((row) => row.number[0]);

    expect(await numbers({})).toEqual(['C', 'B', 'A']);
    expect(await numbers({ view: 'not-finished' })).toEqual(['B', 'A']);
    expect(await numbers({ view: 'voided' })).toEqual(['C']);
    expect(await numbers({ view: 'confirmed' })).toEqual([]);
    expect(await numbers({ fleet: 'auspost' })).toEqual(['C']);
    expect(await numbers({ issuedFrom: '2026-12-01', issuedTo: '2026-12-09' })).toEqual(['B']);
    expect(await numbers({ difference: 'over' })).toEqual(['A']);
    expect(await numbers({ difference: 'under' })).toEqual(['B']);
    expect(await numbers({ difference: 'none' })).toEqual(['C']);
    expect(await numbers({ sort: 'total', direction: 'asc' })).toEqual(['B', 'C', 'A']);
    expect(await numbers({ sort: 'number', direction: 'asc' })).toEqual(['A', 'B', 'C']);
    // An underscore is a letter, and a courier is found by its name.
    expect((await list({ q: `Z${tag}` })).total).toBe(0);
    const named = await list({ q: 'zoom', issuedFrom: '2026-11-01', issuedTo: '2026-11-01' });
    expect(named.items.map((row) => row.id)).toContain(first.invoice.id);

    const { counts, currency, fleets } = await list({});
    expect(currency).toBe(currencyOf(market));
    expect(fleets).toEqual(code === 'AU' ? ['zoom2u', 'fake_test'] : ['zoom2u']);
    expect(counts.all).toBe(counts['not-finished'] + counts.confirmed + counts.voided);
    expect(counts['not-finished']).toBeGreaterThanOrEqual(2);
    expect(counts.voided).toBeGreaterThanOrEqual(1);

    const pages = await list({ q: `_${tag}`, page: 2, pageSize: 2 });
    expect(pages).toMatchObject({ total: 3, hasNext: false, items: [{ id: first.invoice.id }] });
    const next = await list({ q: `_${tag}`, pageSize: 2, paging: 'prev-next' });
    expect(next).toMatchObject({ total: null, hasNext: true });
    expect(next.items.map((row) => row.id)).toEqual([third.invoice.id, second.invoice.id]);
    // What was stored is what is read.
    expect(next.items[1]).toEqual(second.invoice);
  });

  it('refuses a query it does not know', async () => {
    const refused = async (query: object) => {
      const result = await new ListCourierInvoices(gate, deps).execute(admin, { ...query });
      return result.ok ? null : result.error;
    };
    for (const [query, path, fieldCode] of [
      [{ status: 'open' }, 'status', 'unknown'],
      [{ view: 'open' }, 'view', 'value'],
      [{ fleet: 'nobody' }, 'fleet', 'value'],
      [{ q: 'x'.repeat(61) }, 'q', 'format'],
      [{ issuedFrom: '2026-02-30' }, 'issuedFrom', 'format'],
      [{ issuedFrom: '2026-12-02', issuedTo: '2026-12-01' }, 'issuedTo', 'range'],
      [{ sort: 'fleet' }, 'sort', 'value'],
      [{ pageSize: 101 }, 'pageSize', 'range'],
      [{ page: 10_001, pageSize: 100 }, 'page', 'too-deep'],
    ] as const) {
      expect(await refused(query)).toEqual({
        code: 'validation.failed',
        fields: [{ path, code: fieldCode }],
      });
    }
  });

  const mixed: readonly LineFields[] = [
    { courierReference: 'del_a', chargedOn: '2026-12-02' },
    { courierReference: null, orderReference: 'MP-AAAA_AAAA', kind: 'waiting', billedMinor: 50n },
    { kind: 'adjustment', billedMinor: -200n, decision: 'closed' },
    { result: 'not-found', billedMinor: 3000n, gstMinor: 273n, decision: 'disputed' },
  ];

  it('lists the lines of one invoice, the problems first, in the order of the file', async () => {
    const booking = await book('2026-03-01T00:00:00Z');
    const matched: LineFields = {
      result: 'matched',
      bookingId: booking.id,
      sellerOrderId: booking.sellerOrderId,
      sellerOrderReference: 'MP-7K3D-9QXA-1',
      estimateMinor: 1000n,
    };
    const { invoice, lines: stored } = await store({ fleet: 'doordash_drive' }, [
      ...mixed,
      matched,
    ]);
    const rows = async (query: object = {}) =>
      (await lines(invoice.id, query)).items.map((line) => line.rowNumber);

    const page = await lines(invoice.id);
    expect(page.items).toEqual(stored.slice(0, 4));
    expect(page).toMatchObject({
      total: 4,
      currency: currencyOf(market),
      counts: { all: 5, problems: 4, 'not-found': 4, matched: 1, 'price-different': 0 },
    });
    expect(await rows({ view: 'all', sort: 'billed' })).toEqual([5, 2, 6, 3, 4]);
    expect(await rows({ view: 'all', sort: 'estimate' })).toEqual([6, 2, 3, 4, 5]);
    expect(await rows({ sort: 'charged', direction: 'asc' })).toEqual([2, 3, 4, 5]);
    expect(await rows({ view: 'matched' })).toEqual([6]);
    expect(await rows({ kind: 'waiting' })).toEqual([3]);
    expect(await rows({ decision: 'none' })).toEqual([2, 3]);
    expect(await rows({ decision: 'disputed' })).toEqual([5]);
    expect(await rows({ decision: 'closed' })).toEqual([4]);
    expect(await rows({ q: 'DEL_A' })).toEqual([2]);
    expect(await rows({ q: 'aaaa_' })).toEqual([3]);
    expect(await rows({ view: 'all', q: '7k3d' })).toEqual([6]);
  });

  it('answers not found for an id of another Market, and for text that is no id', async () => {
    const { invoice } = await store({}, [{}], other);
    for (const invoiceId of [invoice.id, 'x']) {
      const notFound = { ok: false, error: { code: 'shipping.courier-invoice-not-found' } };
      expect(await new ViewCourierInvoice(gate, deps).execute(admin, invoiceId)).toEqual(notFound);
      const input = { invoiceId, query: {} };
      expect(await new ListCourierInvoiceLines(gate, deps).execute(admin, input)).toEqual(notFound);
      expect(await new ExportCourierInvoiceLines(gate, deps).execute(admin, input)).toEqual(
        notFound,
      );
    }
  });

  it('counts the deliveries of its days that no invoice bills', async () => {
    // Both Market runs share one database, so each has its own month. The first two days of it in
    // Brisbane end and start at 14:00 in UTC.
    const [before, month] = code === 'AU' ? ['2026-05-31', '2026-06'] : ['2026-07-31', '2026-08'];
    const [billed, voided, replaced, cancelled] = [
      await book(`${month}-01T00:00:00Z`),
      await book(`${month}-01T01:00:00Z`),
      await book(`${month}-01T02:00:00Z`),
      await book(`${month}-01T03:00:00Z`),
    ];
    await book(`${before}T14:00:00Z`);
    await book(`${before}T13:59:59Z`);
    await book(`${month}-02T13:59:59Z`);
    await book(`${month}-02T14:00:00Z`);
    await book(`${month}-01T04:00:00Z`, other);
    const bookings = new PrismaCarrierBookingRepository(db.service);
    await write(market, () => bookings.supersede(market, replaced.id, NOW));
    await write(market, () =>
      db.service.tx(market).shippingCarrierBooking.updateMany({
        where: { marketId: market.marketId, id: cancelled.id },
        data: { progress: 'cancelled' },
      }),
    );
    const lineOf = (booking: typeof billed): LineFields => ({
      result: 'extra-charge',
      bookingId: booking.id,
      sellerOrderId: booking.sellerOrderId,
    });
    const days = {
      fleet: 'doordash_drive',
      periodFrom: `${month}-01`,
      periodTo: `${month}-02`,
    } as const;
    const gone = await store({ ...days, status: 'voided' }, [lineOf(voided)]);
    const { invoice } = await store(days, [lineOf(billed), ...mixed]);
    const view = async (invoiceId: Id<'CourierInvoice'>) =>
      value(await new ViewCourierInvoice(gate, deps).execute(admin, invoiceId));
    expect(await view(invoice.id)).toEqual({
      invoice,
      counts: expect.objectContaining({ all: 5, problems: 5, 'extra-charge': 1 }) as unknown,
      decidedCount: 2,
      disputedCount: 1,
      lineGst: expect.objectContaining({ knownMinor: 273n, unknownCount: 4 }) as unknown,
      // The voided one, the first second and the last second.
      notOnInvoiceCount: 3,
    });
    expect((await view(gone.invoice.id)).notOnInvoiceCount).toBeNull();
    expect((await view((await store()).invoice.id)).notOnInvoiceCount).toBeNull();
  });

  it('adds up the GST the lines state and counts the lines that do not', async () => {
    const gst = [90n, null, -10n, 0n, null].map((gstMinor, index): LineFields => ({
      gstMinor,
      ...((gstMinor === -10n || index === 4) && { kind: 'adjustment', billedMinor: -100n }),
    }));
    const { invoice } = await store({}, gst);
    const seen = value(await new ViewCourierInvoice(gate, deps).execute(admin, invoice.id));
    expect(seen.lineGst).toEqual({
      knownMinor: 80n,
      unknownCount: 2,
      unknownChargesMinor: 1000n,
      unknownCreditsMinor: -100n,
    });
  });

  it('exports the chosen or filtered rows; an unknown amount stays empty', async () => {
    const tag = ids.next<string>().slice(-12);
    const late = await store({ number: `=1+${tag}`, totalMinor: 1250n });
    const early = await store({ number: `E-${tag}`, issuedOn: '2026-12-01' }, mixed);
    const exportList = async (query: object) =>
      textOf(value(await new ExportCourierInvoices(gate, deps).execute(admin, { ...query })));
    const header = 'Invoice,Courier,Invoice total,Difference from estimate,Currency,Status';
    const currency = currencyOf(market);
    const lateRow = `'=1+${tag},Zoom2u,${text(1250)},${text(250)},${currency},Not finished`;
    const earlyRow = `E-${tag},Zoom2u,${text(1000)},${text(0)},${currency},Not finished`;
    expect(await exportList({ q: tag })).toEqual([header, lateRow, earlyRow]);
    expect(await exportList({ ids: `${early.invoice.id},${late.invoice.id}` })).toEqual([
      header,
      earlyRow,
      lateRow,
    ]);
    expect(await exportList({ ids: early.invoice.id, columns: 'issued,to-decide' })).toEqual([
      `${header},Invoice date,Lines to decide`,
      `${earlyRow},2026-12-01,2`,
    ]);
    // A negative amount is guarded in a CSV like any other cell that starts with a minus sign.
    const under = await store({ number: `U-${tag}`, totalMinor: 900n });
    expect(await exportList({ ids: under.invoice.id })).toEqual([
      header,
      `U-${tag},Zoom2u,${text(900)},'${text(-100)},${currency},Not finished`,
    ]);

    const missing = { ids: ids.next<string>() };
    expect(await new ExportCourierInvoices(gate, deps).execute(admin, missing)).toEqual({
      ok: false,
      error: { code: 'shipping.courier-invoice-not-found' },
    });

    const exportLines = async (query: object) =>
      textOf(
        value(
          await new ExportCourierInvoiceLines(gate, deps).execute(admin, {
            invoiceId: early.invoice.id,
            query: { ...query },
          }),
        ),
      );
    const file = await exportLines({ columns: 'charge,gst,decision' });
    expect(file).toHaveLength(5);
    expect(file[0]).toBe(
      'Row in the file,Delivery,Result,Our estimate,Billed,Difference,Currency,Type of charge,GST,Decision',
    );
    expect(file[4]).toBe(`5,,Not found,,${text(3000)},,${currency},Delivery,${text(273)},Disputed`);
    expect(await exportLines({ ids: early.lines[1]!.id })).toEqual([
      file[0]!.split(',').slice(0, 7).join(','),
      `3,,Not found,,${text(50)},,${currency}`,
    ]);
  });
});
