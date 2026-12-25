import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { CourierInvoiceDependencies } from '../../src/modules/shipping/application/shipping-dependencies';
import { ConfirmCourierInvoice } from '../../src/modules/shipping/application/use-cases/confirm-courier-invoice.use-case';
import { DecideCourierInvoiceLines } from '../../src/modules/shipping/application/use-cases/decide-courier-invoice-lines.use-case';
import { EnterCourierInvoiceGst } from '../../src/modules/shipping/application/use-cases/enter-courier-invoice-gst.use-case';
import { VoidCourierInvoice } from '../../src/modules/shipping/application/use-cases/void-courier-invoice.use-case';
import { SHIPPING_AUDIT_ACTIONS } from '../../src/modules/shipping/domain/audit';
import { newBooking } from '../../src/modules/shipping/domain/carrier-booking';
import type {
  CourierInvoice,
  CourierInvoiceLine,
} from '../../src/modules/shipping/domain/courier-invoice';
import { PrismaCarrierBookingRepository } from '../../src/modules/shipping/infrastructure/prisma-carrier-booking.repository';
import { PrismaCourierInvoiceListReader } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice-list.reader';
import { PrismaCourierInvoiceRepository } from '../../src/modules/shipping/infrastructure/prisma-courier-invoice.repository';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
import { FakeStepUp } from '../support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// Deciding on the lines of a courier's invoice, confirming it and voiding it on PostgreSQL, as the
// application role, in both Market fixtures: what each writes, the charge no two invoices can count,
// the two-step code, the audit rows and the events. The rules of one line are in
// domain/courier-invoice-decision.spec.ts.

const NOW = Temporal.Instant.from('2026-12-24T02:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
// Never a polled fleet: shipping-carrier-bookings.db-spec.ts lists every open booking of those.
const FLEET = 'doordash_drive' as const;

describe.each(TEST_MARKETS)('deciding on a courier invoice in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const adminOf = (m: MarketContext): CallContext =>
    testCallContext(
      m,
      testAuthenticatedActor(m, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'courier-invoice-decisions',
    );
  const admin = adminOf(market);
  let db: Persistence;
  let owner: Client;
  let stepUp: FakeStepUp;
  let events: { type: string; aggregateVersion: number; payload: unknown }[];
  let deps: CourierInvoiceDependencies;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    const catalogue = new AuditActionCatalogue();
    catalogue.register('shipping', SHIPPING_AUDIT_ACTIONS);
    catalogue.seal();
    deps = {
      unitOfWork: db.unitOfWork,
      clock: new FixedClock(NOW),
      ids,
      audit: PersistenceModule.auditWriterFor('shipping').useFactory(
        catalogue,
        ids,
        { now: () => Temporal.Now.instant() },
        NO_PERMISSION_KEYS,
      ) as AuditWriter,
      outbox: {
        append: (_context: unknown, records: typeof events) => {
          events.push(...records);
          return Promise.resolve();
        },
      },
      stepUp: {
        consume: (context: CallContext, key: string, subject?: string) =>
          stepUp.consume(context, key, subject),
      },
      invoices: new PrismaCourierInvoiceRepository(db.service),
      invoiceLists: new PrismaCourierInvoiceListReader(db.service),
    } as unknown as CourierInvoiceDependencies;
  });
  afterAll(async () => {
    await db.close();
    await owner.end();
  });
  beforeEach(() => {
    stepUp = new FakeStepUp();
    events = [];
  });

  const value = <T>(result: Result<T, unknown>): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const write = async (m: MarketContext, work: () => Promise<unknown>) =>
    value(await db.unitOfWork.run(m, async () => ok(await work())));

  const book = async () => {
    const booking = newBooking({
      id: ids.next<'CarrierBooking'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      orderId: ids.next<'Order'>(),
      sellerId: ids.next<'Seller'>(),
      fleet: FLEET,
      carrierReference: ids.next(),
      carrierStatus: 'created',
      now: NOW,
    });
    await write(market, () =>
      new PrismaCarrierBookingRepository(db.service).insert(market, booking),
    );
    return { bookingId: booking.id, sellerOrderId: booking.sellerOrderId };
  };
  type LineFields = Partial<CourierInvoiceLine>;
  /** An open invoice as adding one stores it. */
  const store = async (
    lineFields: readonly LineFields[],
    fields: Partial<CourierInvoice> = {},
    m: MarketContext = market,
  ) => {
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
    const invoice: CourierInvoice = {
      id: ids.next<'CourierInvoice'>(),
      fleet: FLEET,
      number: `D-${ids.next<string>()}`,
      issuedOn: '2026-12-20',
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
      createdAt: NOW,
      createdBy: account,
      updatedAt: NOW,
      updatedBy: account,
      confirmedAt: null,
      confirmedBy: null,
      voidedAt: null,
      voidedBy: null,
      voidReason: null,
      ...fields,
    };
    await write(m, () => new PrismaCourierInvoiceRepository(db.service).insert(m, invoice, lines));
    return { id: invoice.id, number: invoice.number, lines: lines.map((line) => line.id) };
  };

  const decide = (invoiceId: string, input: object, context = admin) =>
    new DecideCourierInvoiceLines(gate, deps).execute(context, { ...input, invoiceId });
  const confirm = (invoiceId: string, version: unknown, context = admin) =>
    new ConfirmCourierInvoice(gate, deps).execute(context, { invoiceId, version });
  const cancel = (invoiceId: string, version: unknown, reason: unknown = 'Sent twice') =>
    new VoidCourierInvoice(gate, deps).execute(admin, { invoiceId, version, reason });
  const enterGst = (invoiceId: string, input: object, context = admin) =>
    new EnterCourierInvoiceGst(gate, deps).execute(context, {
      version: 1,
      gstMinor: '91',
      reason: 'From the paper',
      ...input,
      invoiceId,
    });
  const code_ = (result: Result<unknown, { code: string }>) =>
    result.ok ? 'ok' : result.error.code;

  const linesOf = async (invoiceId: string) =>
    (
      await owner.query<{ kind: string; result: string; decision: string | null; counts: boolean }>(
        `SELECT kind, result, decision, counts FROM shipping.courier_invoice_lines
          WHERE invoice_id = $1 ORDER BY row_number`,
        [invoiceId],
      )
    ).rows.map((row) => [row.kind, row.result, row.decision, row.counts]);
  const auditOf = async (invoiceId: string) =>
    (
      await owner.query<{ action: string; before: unknown; after: unknown }>(
        `SELECT action, before, after FROM platform.audit_log
          WHERE market_id = $1 AND target_id = $2 ORDER BY occurred_at, id`,
        [market.marketId, invoiceId],
      )
    ).rows;

  it('takes an invoice from its decisions to Confirm, a settled dispute and Void', async () => {
    const [a, b] = [await book(), await book()];
    const invoice = await store([
      { result: 'matched', ...a },
      { result: 'price-different', ...b },
      { result: 'extra-charge', kind: 'return', ...b },
      { result: 'not-found' },
      { result: 'already-billed', ...a },
      { result: 'extra-charge', kind: 'adjustment', billedMinor: -300n, ...a },
    ]);
    const [, price, extra, , repeat, credit] = invoice.lines as string[];

    // A bulk Accept takes what can be accepted and says why it left the rest.
    expect(value(await decide(invoice.id, { action: 'accept', filter: { view: 'all' } }))).toEqual({
      id: invoice.id,
      status: 'open',
      undecidedCount: 2,
      version: 2,
      changedCount: 3,
      skipped: [
        { code: 'matched', count: 1 },
        { code: 'not-acceptable', count: 2 },
      ],
    });
    expect(await confirm(invoice.id, 2)).toEqual({
      ok: false,
      error: { code: 'shipping.courier-invoice-undecided', undecidedCount: 2 },
    });
    value(await decide(invoice.id, { action: 'set-kind', kind: 'waiting', ids: [repeat] }));
    value(await decide(invoice.id, { action: 'accept', ids: [repeat] }));
    value(await decide(invoice.id, { action: 'undo', ids: [extra] }));
    const last = value(
      await decide(invoice.id, { action: 'dispute', filter: { view: 'problems' } }),
    );
    expect(last).toMatchObject({ undecidedCount: 0, version: 6, changedCount: 2 });
    expect(events).toEqual([]);
    expect(stepUp.spent).toEqual([]);

    expect(value(await confirm(invoice.id, 6))).toEqual({
      id: invoice.id,
      status: 'confirmed',
      undecidedCount: 0,
      version: 7,
    });
    expect(await linesOf(invoice.id)).toEqual([
      ['delivery', 'matched', null, true],
      ['delivery', 'price-different', 'accepted', true],
      ['return', 'extra-charge', 'disputed', false],
      ['delivery', 'not-found', 'disputed', false],
      ['waiting', 'extra-charge', 'accepted', true],
      ['adjustment', 'extra-charge', 'accepted', true],
    ]);
    expect(code_(await decide(invoice.id, { action: 'undo', ids: [price] }))).toBe(
      'shipping.courier-invoice-confirmed',
    );
    expect(code_(await confirm(invoice.id, 7))).toBe('shipping.courier-invoice-confirmed');

    // The courier answered: one dispute is lost, the other is over.
    const disputed = { view: 'problems', decision: 'disputed' };
    expect(value(await decide(invoice.id, { action: 'accept', filter: disputed }))).toMatchObject({
      changedCount: 1,
      skipped: [{ code: 'not-acceptable', count: 1 }],
      version: 8,
    });
    expect(value(await decide(invoice.id, { action: 'close', filter: disputed }))).toMatchObject({
      changedCount: 1,
      version: 9,
    });
    expect((await linesOf(invoice.id)).slice(2, 4)).toEqual([
      ['return', 'extra-charge', 'accepted', true],
      ['delivery', 'not-found', 'closed', false],
    ]);

    expect(value(await cancel(invoice.id, 9))).toMatchObject({ status: 'voided', version: 10 });
    expect((await linesOf(invoice.id)).map((line) => line[3])).toEqual(Array(6).fill(false));
    expect(stepUp.spent).toEqual([
      'shipping.courier-invoice.confirm',
      'shipping.courier-invoice.void',
    ]);
    const payload = { invoiceId: invoice.id };
    expect(events).toEqual(
      [
        ['shipping.courier-invoice-confirmed.v1', 7],
        ['shipping.courier-invoice-dispute-settled.v1', 8],
        ['shipping.courier-invoice-dispute-settled.v1', 9],
        ['shipping.courier-invoice-voided.v1', 10],
      ].map(
        ([type, aggregateVersion]) =>
          expect.objectContaining({ type, aggregateVersion, payload }) as unknown,
      ),
    );

    const audit = await auditOf(invoice.id);
    expect(audit.map(({ action }) => action.replace('shipping.courier-invoice.', ''))).toEqual([
      ...Array<string>(5).fill('lines-decided'),
      'confirmed',
      'lines-decided',
      'lines-decided',
      'voided',
    ]);
    expect(audit[0]?.after).toEqual({
      action: 'accept',
      kind: null,
      changedCount: 3,
      skippedCount: 3,
      undecidedCount: 2,
      lineIds: [price, extra, credit],
    });
    expect(audit[5]?.after).toEqual({
      lineCount: 6,
      countedCount: 4,
      disputedCount: 2,
      version: 7,
    });
    expect(audit[8]).toMatchObject({
      before: { status: 'confirmed' },
      after: { status: 'voided', version: 10 },
    });
    // The words of an admin stay on the invoice.
    expect(JSON.stringify(audit)).not.toContain('Sent twice');
  });

  it('confirms one of two invoices that charge the same delivery at the same time', async () => {
    const booking = await book();
    // Adding and deciding never leave two such lines: stored by hand to try Confirm alone.
    const both = [
      await store([{ result: 'matched', ...booking }]),
      await store([{ result: 'matched', ...booking }]),
    ];
    const answers = await Promise.all(both.map(({ id }) => confirm(id, 1)));
    expect(answers.map(code_).sort()).toEqual(['ok', 'shipping.courier-invoice-charge-taken']);
    expect(answers.find((answer) => !answer.ok)).toEqual({
      ok: false,
      error: {
        code: 'shipping.courier-invoice-charge-taken',
        rows: [{ rowNumber: 2, code: 'charge-taken' }],
        rowCount: 1,
      },
    });
    const counted = (await Promise.all(both.map(({ id }) => linesOf(id)))).flat();
    expect(counted.map((line) => line[3]).sort()).toEqual([false, true]);
    // The refused one spent no code and told nobody.
    expect(stepUp.spent).toHaveLength(1);
    expect(events).toHaveLength(1);

    // Voiding the confirmed one frees the charge.
    const won = answers.findIndex((answer) => answer.ok);
    value(await cancel(both[won]!.id, 2));
    expect(code_(await confirm(both[1 - won]!.id, 1))).toBe('ok');
  });

  it('gives a disputed charge back only while no other line took it', async () => {
    const booking = await book();
    const first = await store([{ result: 'price-different', ...booking }]);
    value(await decide(first.id, { action: 'dispute', filter: { view: 'problems' } }));
    const second = await store([{ result: 'matched', ...booking }]);
    const taken = { changedCount: 0, version: 2, skipped: [{ code: 'charge-taken', count: 1 }] };
    expect(value(await decide(first.id, { action: 'undo', ids: first.lines }))).toMatchObject(
      taken,
    );
    value(await confirm(first.id, 2));
    expect(value(await decide(first.id, { action: 'accept', ids: first.lines }))).toMatchObject({
      ...taken,
      version: 3,
    });
    // An open invoice holds its charges too, until it is voided; that asks for no code.
    stepUp.proofs = 0;
    value(await cancel(second.id, 1));
    expect(events).toHaveLength(1);
    expect(value(await decide(first.id, { action: 'accept', ids: first.lines }))).toMatchObject({
      changedCount: 1,
    });
  });

  it('gives one kind to one of two repeated lines of a request', async () => {
    const booking = await book();
    const repeat: LineFields = { result: 'already-billed', ...booking };
    const invoice = await store([repeat, repeat]);
    const renamed = { action: 'set-kind', kind: 'waiting', ids: invoice.lines };
    expect(value(await decide(invoice.id, renamed))).toMatchObject({
      changedCount: 1,
      skipped: [{ code: 'charge-taken', count: 1 }],
      undecidedCount: 2,
    });
    value(await decide(invoice.id, { action: 'undo', filter: { view: 'all' } }));
    expect(await linesOf(invoice.id)).toEqual(
      Array(2).fill(['delivery', 'already-billed', null, false]),
    );
  });

  it('changes nothing without a fresh code, and asks for one only when it is needed', async () => {
    const invoice = await store([{ result: 'matched', ...(await book()) }]);
    stepUp.proofs = 0;
    const refused = (action: string) => ({
      ok: false,
      error: { code: 'second-factor.required', actionKey: `shipping.courier-invoice.${action}` },
    });
    expect(await confirm(invoice.id, 1)).toEqual(refused('confirm'));
    expect(await linesOf(invoice.id)).toEqual([['delivery', 'matched', null, false]]);
    stepUp.proofs = 1;
    value(await confirm(invoice.id, 1));
    expect(await cancel(invoice.id, 2)).toEqual(refused('void'));
    expect((await linesOf(invoice.id))[0]?.[3]).toBe(true);
    stepUp.enrolled = false;
    expect(code_(await cancel(invoice.id, 2))).toBe('second-factor.enrolment-required');
  });

  it('refuses Confirm and Void on a version the admin did not see, or a wrong total', async () => {
    const wrongTotal = await store([{ result: 'matched', ...(await book()) }], {
      totalMinor: 999n,
    });
    expect(code_(await confirm(wrongTotal.id, 1))).toBe('shipping.courier-invoice-total-mismatch');
    expect(code_(await confirm(wrongTotal.id, 2))).toBe('shipping.courier-invoice-conflict');
    expect(code_(await cancel(wrongTotal.id, 2))).toBe('shipping.courier-invoice-conflict');
    value(await cancel(wrongTotal.id, 1, '  Wrong total\nadd it again '));
    const { rows } = await owner.query<{ void_reason: string; counts: string }>(
      `SELECT void_reason, status FROM shipping.courier_invoices WHERE id = $1`,
      [wrongTotal.id],
    );
    expect(rows).toEqual([{ void_reason: 'Wrong total\nadd it again', status: 'voided' }]);
    expect(code_(await cancel(wrongTotal.id, 2))).toBe('shipping.courier-invoice-voided');
    expect(code_(await confirm(wrongTotal.id, 2))).toBe('shipping.courier-invoice-voided');
    const any = { action: 'accept', filter: { view: 'all' } };
    expect(code_(await decide(wrongTotal.id, any))).toBe('shipping.courier-invoice-voided');
    // Its number is free again.
    await store([{}], { number: wrongTotal.number });
  });

  it('reaches no invoice of another Market and no line of another invoice', async () => {
    const foreign = await store([{}], {}, other);
    const [mine, second] = [await store([{}]), await store([{}])];
    const all = { action: 'dispute', filter: { view: 'all' } };
    for (const invoiceId of [foreign.id, 'x']) {
      for (const result of [
        await decide(invoiceId, all),
        await confirm(invoiceId, 1),
        await cancel(invoiceId, 1),
      ]) {
        expect(code_(result)).toBe('shipping.courier-invoice-not-found');
      }
    }
    expect(
      code_(await decide(mine.id, { action: 'dispute', ids: [...mine.lines, ...second.lines] })),
    ).toBe('shipping.courier-invoice-line-not-found');
    expect((await linesOf(mine.id))[0]?.[2]).toBeNull();
  });

  it('keeps the GST entered from the paper beside lines that stay unknown', async () => {
    const booking = await book();
    const { id: invoiceId } = await store([
      { result: 'matched', ...booking },
      { result: 'matched', ...(await book()), gstMinor: 50n },
    ]);
    // Open: the code of its Confirm covers it.
    stepUp.proofs = 0;
    expect(value(await enterGst(invoiceId, { reason: ' From the paper ' }))).toEqual({
      id: invoiceId,
      status: 'open',
      undecidedCount: 0,
      version: 2,
    });
    stepUp.proofs = 1;
    value(await confirm(invoiceId, 2));

    // Confirmed: a correction needs a code for this invoice at this version.
    expect(await enterGst(invoiceId, { version: 3, gstMinor: '60' })).toEqual({
      ok: false,
      error: { code: 'second-factor.required', actionKey: 'shipping.courier-invoice.enter-gst' },
    });
    stepUp.proofs = 1;
    value(await enterGst(invoiceId, { version: 3, gstMinor: '60', reason: 'Read again' }));
    expect(stepUp.spent.at(-1)).toBe('shipping.courier-invoice.enter-gst');
    expect(stepUp.subjects.at(-1)).toBe(`${invoiceId}:3`);

    const { rows } = await owner.query(
      `SELECT i.gst_entered_minor, i.gst_entered_by, i.gst_entered_reason, i.version,
              array_agg(l.gst_minor ORDER BY l.row_number) AS gst
         FROM shipping.courier_invoices i JOIN shipping.courier_invoice_lines l
           ON l.market_id = i.market_id AND l.invoice_id = i.id
        WHERE i.id = $1 GROUP BY i.id`,
      [invoiceId],
    );
    expect(rows).toEqual([
      {
        gst_entered_minor: '60',
        gst_entered_by: admin.actor.kind === 'authenticated' ? admin.actor.accountId : null,
        gst_entered_reason: 'Read again',
        version: 4,
        gst: [null, '50'],
      },
    ]);
    const audit = (await auditOf(invoiceId)).filter(({ action }) => action.endsWith('gst-entered'));
    expect(audit).toMatchObject([
      {
        before: { gstMinor: null, version: 1 },
        after: { gstMinor: 91, version: 2, status: 'open', reasonGiven: true },
      },
      {
        before: { gstMinor: 91, version: 3 },
        after: { gstMinor: 60, version: 4, status: 'confirmed', reasonGiven: true },
      },
    ]);
    expect(audit[0]?.after).toMatchObject({ stepUpSessionId: null, stepUpVerifiedAt: null });
    expect(audit[1]?.after).toMatchObject({
      stepUpSessionId: expect.any(String) as unknown,
      stepUpVerifiedAt: expect.any(String) as unknown,
    });
    expect(JSON.stringify(audit)).not.toMatch(/paper|Read again/);
  });

  it('takes no GST that is known, does not fit or is for something else', async () => {
    const known = await store([{ gstMinor: 0n }]);
    expect(code_(await enterGst(known.id, {}))).toBe('shipping.courier-invoice-gst-known');
    const { id: invoiceId } = await store([{}]);
    expect(code_(await enterGst(invoiceId, { version: 2 }))).toBe(
      'shipping.courier-invoice-conflict',
    );
    for (const [input, path, issue] of [
      [{ gstMinor: '1000' }, 'gstMinor', 'range'],
      [{ gstMinor: '-1' }, 'gstMinor', 'range'],
      [{ gstMinor: 91 }, 'gstMinor', 'format'],
      [{ gstMinor: '9.1' }, 'gstMinor', 'format'],
      [{ gstMinor: undefined }, 'gstMinor', 'format'],
      [{ version: '1' }, 'version', 'format'],
    ] as const) {
      expect([input, await enterGst(invoiceId, input)]).toEqual([
        input,
        { ok: false, error: { code: 'validation.failed', fields: [{ path, code: issue }] } },
      ]);
    }
    expect(code_(await enterGst(invoiceId, { reason: ' ' }))).toBe('validation.failed');
    // Never less than the GST other lines state; more than a total that a credit without GST lowers.
    const mixed = await store([{ gstMinor: 50n }, {}]);
    expect(code_(await enterGst(mixed.id, { gstMinor: '0' }))).toBe('validation.failed');
    const credited = await store([{}, { kind: 'adjustment', billedMinor: -1000n }]);
    expect(code_(await enterGst(credited.id, {}))).toBe('ok');
    const foreign = await store([{}], {}, other);
    for (const elsewhere of [foreign.id, 'x']) {
      expect(code_(await enterGst(elsewhere, {}))).toBe('shipping.courier-invoice-not-found');
    }
    const actingAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { sellerId: ids.next<'Seller'>() } },
    } as unknown as CallContext;
    expect(code_(await enterGst(invoiceId, {}, actingAs))).toBe('access.denied');
    value(await cancel(invoiceId, 1));
    expect(code_(await enterGst(invoiceId, { version: 2 }))).toBe(
      'shipping.courier-invoice-voided',
    );
    expect(stepUp.spent).toEqual([]);
  });

  it('refuses a request it cannot read, and never takes a missing choice for every line', async () => {
    const { id: invoiceId, lines } = await store([{}]);
    const view = 'all';
    for (const [input, path, issue] of [
      [{ action: 'pay', ids: lines }, 'action', 'value'],
      [{ action: 'set-kind', ids: lines }, 'kind', 'value'],
      [{ action: 'set-kind', kind: 'delivery', ids: lines }, 'kind', 'value'],
      [{ action: 'accept', kind: 'waiting', ids: lines }, 'kind', 'unknown'],
      [{ action: 'accept' }, 'ids', 'choice'],
      [{ action: 'accept', ids: lines, filter: { view } }, 'ids', 'choice'],
      [{ action: 'accept', ids: [] }, 'ids', 'range'],
      [{ action: 'accept', ids: Array(201).fill(lines[0]) }, 'ids', 'range'],
      [{ action: 'accept', ids: ['x'] }, 'ids', 'format'],
      [{ action: 'accept', filter: [] }, 'filter', 'type'],
      [{ action: 'accept', filter: {} }, 'filter.view', 'required'],
      [{ action: 'accept', filter: { view, brand: 'x' } }, 'filter', 'unknown-field'],
      [{ action: 'accept', filter: { view, kind: 'tip' } }, 'filter.kind', 'value'],
    ] as const) {
      expect([input, await decide(invoiceId, input)]).toEqual([
        input,
        { ok: false, error: { code: 'validation.failed', fields: [{ path, code: issue }] } },
      ]);
    }
    expect(code_(await decide(invoiceId, { action: 'close', ids: lines }))).toBe(
      'shipping.courier-invoice-not-confirmed',
    );
    for (const version of [undefined, 0, '1', 1.5]) {
      expect(code_(await confirm(invoiceId, version))).toBe('validation.failed');
    }
    for (const reason of [null, '  ', 'x'.repeat(501), 'a\u0000b']) {
      expect(code_(await cancel(invoiceId, 1, reason))).toBe('validation.failed');
    }
  });

  it('lets nobody act in an acting-as session', async () => {
    const { id: invoiceId, lines } = await store([{}]);
    const actingAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { sellerId: ids.next<'Seller'>() } },
    } as unknown as CallContext;
    expect(code_(await decide(invoiceId, { action: 'dispute', ids: lines }, actingAs))).toBe(
      'access.denied',
    );
    expect(code_(await confirm(invoiceId, 1, actingAs))).toBe('access.denied');
  });

  it('decides on and confirms 5,000 lines within its units', async () => {
    const booking = await book();
    const invoice = await store(
      Array.from({ length: 5000 }, (): LineFields => ({
        result: 'extra-charge',
        kind: 'other',
        ...booking,
      })),
    );
    expect(
      value(await decide(invoice.id, { action: 'accept', filter: { view: 'problems' } })),
    ).toMatchObject({ changedCount: 5000, undecidedCount: 0 });
    expect(value(await confirm(invoice.id, 2))).toMatchObject({ status: 'confirmed' });
    value(await cancel(invoice.id, 3));
  });
});
