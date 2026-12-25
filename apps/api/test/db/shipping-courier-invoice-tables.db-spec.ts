import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { newBooking } from '../../src/modules/shipping/domain/carrier-booking';
import type {
  CourierInvoiceLayout,
  CourierInvoiceMapping,
} from '../../src/modules/shipping/domain/courier-invoice';
import { PrismaCarrierBookingRepository } from '../../src/modules/shipping/infrastructure/prisma-carrier-booking.repository';
import { PrismaCourierInvoiceLayoutRepository } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice-layout.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The courier invoice tables (delivery cost report, phase 3) as the application role, in both Market
// fixtures: the remembered layouts, and what the database itself refuses whatever the code does
// (a repeated number, a charge counted twice, a booking of another Market, a credit that is not an
// adjustment, any update before the decisions exist).

const T0 = Temporal.Instant.from('2026-12-24T02:00:00Z');
const CHECK = '23514';
const UNIQUE = '23505';
const FOREIGN_KEY = '23503';
const DENIED = '42501';

const mapping: CourierInvoiceMapping = {
  columns: {
    amount: 1,
    courierReference: 0,
    orderReference: null,
    kind: 2,
    date: 3,
    gst: null,
  },
  dateFormat: 'dmy',
  amountsIncludeGst: true,
  noGst: false,
  kindWords: [{ word: 'trip', kind: 'delivery' }],
};

describe.each(TEST_MARKETS)('courier invoice tables in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  let db: Persistence;
  let layouts: PrismaCourierInvoiceLayoutRepository;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence();
    layouts = new PrismaCourierInvoiceLayoutRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  describe('the remembered layouts', () => {
    const fleet = 'zoom2u' as const;
    const layout = (digit: string, at: number): CourierInvoiceLayout => ({
      fleet,
      fingerprint: digit.repeat(64),
      mapping,
      updatedAt: T0.add({ minutes: at }),
      updatedBy: ids.next<'Account'>(),
    });

    it('writes a layout over and lists the newest first, in its Market and fleet only', async () => {
      const first = layout('a', 0);
      const second = layout('b', 1);
      await value(market, () => layouts.save(market, first));
      await value(market, () => layouts.save(market, second));
      expect(await value(market, () => layouts.ofFleet(market, fleet))).toEqual([second, first]);

      const changed = { ...first, ...layout('a', 2), mapping: { ...mapping, kindWords: [] } };
      await value(market, () => layouts.save(market, changed));
      expect(await value(market, () => layouts.ofFleet(market, fleet))).toEqual([changed, second]);
      expect(await value(market, () => layouts.ofFleet(market, 'auspost'))).toEqual([]);
      const elsewhere = await value(other, () => layouts.ofFleet(other, fleet));
      expect(elsewhere.map((row) => row.updatedBy)).not.toContain(changed.updatedBy);
    });

    it('leaves out a stored mapping that no longer reads as one', async () => {
      await sql.query(
        `INSERT INTO shipping.courier_invoice_layouts
           (market_id, tenant_id, fleet, fingerprint, mapping, updated_at, updated_by)
         VALUES ($1, $2, 'doordash_drive', $3, '{"columns":{"fee":1}}', now(), $4)`,
        [market.marketId, market.tenantId, 'c'.repeat(64), ids.next()],
      );
      expect(await value(market, () => layouts.ofFleet(market, 'doordash_drive'))).toEqual([]);
    });
  });

  const attempt = (text: string, params: readonly unknown[] = []) =>
    sql.query(text, [...params]).then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );
  const insert = (table: string, row: Readonly<Record<string, unknown>>) => {
    const names = Object.keys(row);
    return attempt(
      `INSERT INTO shipping.${table} (${names.join(', ')})
       VALUES (${names.map((_, index) => `$${String(index + 1)}`).join(', ')})`,
      Object.values(row),
    );
  };
  const invoice = (overrides: Readonly<Record<string, unknown>> = {}) => ({
    id: ids.next<string>(),
    market_id: market.marketId,
    tenant_id: market.tenantId,
    fleet: 'uber_direct',
    number: ids.next<string>(),
    issued_on: '2026-12-01',
    status: 'open',
    currency,
    total_minor: 1340,
    file_total_minor: 1340,
    estimate_minor: 1200,
    difference_minor: 140,
    line_count: 1,
    estimated_count: 1,
    unknown_estimate_count: 0,
    undecided_count: 1,
    period_from: null,
    period_to: null,
    amounts_included_gst: true,
    version: 1,
    created_at: T0.toString(),
    created_by: ids.next<string>(),
    updated_at: T0.toString(),
    updated_by: ids.next<string>(),
    ...overrides,
  });
  const bookingIn = async (target: MarketContext) => {
    const booking = newBooking({
      id: ids.next<'CarrierBooking'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      orderId: ids.next<'Order'>(),
      sellerId: ids.next<'Seller'>(),
      fleet: 'uber_direct',
      carrierReference: ids.next(),
      carrierStatus: 'SCHEDULED',
      now: T0,
    });
    const bookings = new PrismaCarrierBookingRepository(db.service);
    await value(target, () => bookings.insert(target, booking));
    return booking;
  };
  const decided = (decision: string) => ({
    decision,
    decided_at: T0.toString(),
    decided_by: ids.next<string>(),
  });
  const entered = (minor: number) => ({
    gst_entered_minor: minor,
    gst_entered_at: T0.toString(),
    gst_entered_by: ids.next<string>(),
    gst_entered_reason: 'From the paper',
  });
  let row = 1;
  const line = (invoiceId: string, overrides: Readonly<Record<string, unknown>> = {}) => ({
    id: ids.next<string>(),
    market_id: market.marketId,
    tenant_id: market.tenantId,
    invoice_id: invoiceId,
    row_number: (row += 1),
    kind: 'delivery',
    billed_minor: 1340,
    currency,
    result: 'not-found',
    counts: false,
    ...overrides,
  });

  it('takes a number once per fleet, whatever its case, until the invoice is voided', async () => {
    const number = `INV-${ids.next<string>()}`;
    const voided = {
      status: 'voided',
      voided_at: T0.toString(),
      voided_by: ids.next<string>(),
      void_reason: 'Sent twice',
    };
    expect(await insert('courier_invoices', invoice({ number, ...voided }))).toBe('allowed');
    expect(await insert('courier_invoices', invoice({ number }))).toBe('allowed');
    const again = invoice({ number: number.toLowerCase() });
    expect(await insert('courier_invoices', again)).toBe(UNIQUE);
    expect(await insert('courier_invoices', { ...again, fleet: 'zoom2u' })).toBe('allowed');
    const elsewhere = { ...invoice({ number }), market_id: other.marketId };
    expect(await insert('courier_invoices', elsewhere)).toBe('allowed');
  });

  it('counts a charge of a delivery once per kind across invoices', async () => {
    const [a, b] = [invoice(), invoice()];
    await insert('courier_invoices', a);
    await insert('courier_invoices', b);
    const booking = await bookingIn(market);
    const counted = (invoiceId: string, kind = 'delivery') =>
      insert(
        'courier_invoice_lines',
        line(invoiceId, {
          kind,
          result: 'extra-charge',
          booking_id: booking.id,
          seller_order_id: booking.sellerOrderId,
          ...decided('accepted'),
          counts: true,
        }),
      );
    expect(await counted(a.id)).toBe('allowed');
    expect(await counted(b.id)).toBe(UNIQUE);
    expect(await counted(b.id, 'waiting')).toBe('allowed');
    expect(await counted(a.id, 'adjustment')).toBe('allowed');
    expect(await counted(b.id, 'adjustment')).toBe('allowed');
  });

  it('refuses an invoice and a line that cannot be right', async () => {
    const confirmed = {
      status: 'confirmed',
      undecided_count: 0,
      confirmed_at: T0.toString(),
      confirmed_by: ids.next<string>(),
    };
    expect(await insert('courier_invoices', invoice(confirmed))).toBe('allowed');
    for (const wrong of [
      { fleet: 'other-courier' },
      { number: ' INV-1' },
      { status: 'paid' },
      { difference_minor: 0 },
      { undecided_count: 2 },
      { unknown_estimate_count: 1 },
      { status: 'confirmed' },
      { status: 'confirmed', undecided_count: 0 },
      { ...confirmed, undecided_count: 1 },
      { ...confirmed, file_total_minor: 1339 },
      { ...confirmed, status: 'open' },
      { ...confirmed, confirmed_by: null },
      { status: 'voided' },
      { void_reason: 'Sent twice' },
      { period_from: '2026-12-01' },
      { period_from: '2026-12-02', period_to: '2026-12-01' },
      { no_gst: true },
      { no_gst: true, amounts_included_gst: false, ...entered(0) },
      { ...entered(100), gst_entered_by: null },
      { ...entered(100), gst_entered_reason: null },
      { ...entered(100), gst_entered_reason: ' x' },
      { gst_entered_reason: 'From the paper' },
    ]) {
      expect([wrong, await insert('courier_invoices', invoice(wrong))]).toEqual([wrong, CHECK]);
    }
    for (const right of [
      { no_gst: true, amounts_included_gst: false },
      entered(0),
      entered(1339),
      { total_minor: -500, file_total_minor: -500, difference_minor: -1700, ...entered(-45) },
      { total_minor: 0, file_total_minor: 0, difference_minor: -1200, ...entered(91) },
    ]) {
      expect([right, await insert('courier_invoices', invoice(right))]).toEqual([right, 'allowed']);
    }
    const parent = invoice({ total_minor: -500, file_total_minor: -500, difference_minor: -1700 });
    expect(await insert('courier_invoices', parent)).toBe('allowed');
    const booking = await bookingIn(market);
    const booked = { booking_id: booking.id, seller_order_id: booking.sellerOrderId };
    for (const wrong of [
      { kind: 'tip' },
      { billed_minor: -1 },
      { gst_minor: 1341 },
      { gst_minor: -1 },
      { kind: 'adjustment', billed_minor: -100, gst_minor: 9 },
      { result: 'matched', ...booked },
      { result: 'matched', estimate_minor: 1300, ...booked },
      { result: 'extra-charge' },
      { ...booked },
      decided('maybe'),
      { decision: 'disputed' },
      decided('accepted'),
      { result: 'already-billed', ...booked, ...decided('accepted') },
      { result: 'matched', estimate_minor: 1340, ...booked, ...decided('disputed') },
      { file_kind: 'tip' },
      { counts: true },
      { result: 'extra-charge', ...booked, counts: true },
      { result: 'extra-charge', ...booked, ...decided('disputed'), counts: true },
      { result: 'extra-charge', ...booked, ...decided('closed'), counts: true },
    ]) {
      const refused = await insert('courier_invoice_lines', line(parent.id, wrong));
      expect([wrong, refused]).toEqual([wrong, CHECK]);
    }
    for (const right of [
      { kind: 'adjustment', billed_minor: -100, gst_minor: -9 },
      { gst_minor: 0 },
      { gst_minor: null },
      { result: 'matched', estimate_minor: 1340, ...booked },
    ]) {
      expect(await insert('courier_invoice_lines', line(parent.id, right))).toBe('allowed');
    }
  });

  it('never ties a line to an invoice or a booking of another Market', async () => {
    const parent = invoice();
    await insert('courier_invoices', parent);
    const foreign = await bookingIn(other);
    const crossed = line(parent.id, {
      result: 'extra-charge',
      booking_id: foreign.id,
      seller_order_id: foreign.sellerOrderId,
    });
    expect(await insert('courier_invoice_lines', crossed)).toBe(FOREIGN_KEY);
    const moved = { ...line(parent.id), market_id: other.marketId };
    expect(await insert('courier_invoice_lines', moved)).toBe(FOREIGN_KEY);
  });

  it('lets the application change no amount or match, and delete nothing', async () => {
    for (const text of [
      'courier_invoices SET total_minor = 0',
      `courier_invoices SET number = 'x'`,
      'courier_invoices SET no_gst = true',
      'courier_invoice_lines SET billed_minor = 0',
      'courier_invoice_lines SET gst_minor = 0',
      'courier_invoice_lines SET booking_id = NULL',
    ]) {
      expect([text, await attempt(`UPDATE shipping.${text}`)]).toEqual([text, DENIED]);
    }
    expect(await attempt(`DELETE FROM shipping.courier_invoices`)).toBe(DENIED);
    expect(await attempt(`DELETE FROM shipping.courier_invoice_lines`)).toBe(DENIED);
    expect(await attempt(`DELETE FROM shipping.courier_invoice_layouts`)).toBe(DENIED);
  });
});
