import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  issueInvoices,
  planInvoices,
  type InvoicingDependencies,
} from '../../src/modules/ordering/application/invoicing-flow';
import {
  issueAdjustmentNotes,
  planAdjustmentNotes,
} from '../../src/modules/ordering/application/adjustment-note-flow';
import type { AdjustmentNote } from '../../src/modules/ordering/domain/adjustment-note';
import type { Refund } from '../../src/modules/ordering/domain/refund';
import type { Invoice } from '../../src/modules/ordering/domain/invoice';
import type { OrderState } from '../../src/modules/ordering/domain/order';
import { PrismaAdjustmentNoteRepository } from '../../src/modules/ordering/infrastructure/prisma-adjustment-note.repository';
import { PrismaRefundRepository } from '../../src/modules/ordering/infrastructure/prisma-refund.repository';
import { PrismaInvoiceRepository } from '../../src/modules/ordering/infrastructure/prisma-invoice.repository';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { SubjectKeyInvoicePartiesCipher } from '../../src/modules/ordering/infrastructure/subject-key-invoice-parties-cipher';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { LocalKeyWrapper } from '../../src/platform/subject-keys/local-key-wrapper';
import { NodeSubjectKeyService } from '../../src/platform/subject-keys/node-subject-key-service';
import { PrismaSubjectKeyStore } from '../../src/platform/persistence/prisma-subject-key-store';
import {
  FakeLabels,
  FakeSellerZones,
  FakeShipToCipher,
  testReference,
} from '../support/ordering-fakes';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The invoices of paid orders and the notes of refunds on PostgreSQL (tax 3.1 and 3.2), as the application role, on both Market
// fixtures: numbers without a gap under concurrency and rollback, one invoice per seller order, the
// names sealed, and rows that nobody changes. The rules themselves: application/invoicing.spec.ts.

const T0 = Temporal.Instant.from('2026-12-27T15:30:00Z');

describe.each(TEST_MARKETS)('invoices in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const inclusive = code === 'AU';
  const currency = inclusive ? 'AUD' : 'JPY';
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const context: CallContext = testCallContext(market, 'system');
  let db: Persistence;
  let owner: Client;
  let orders: PrismaOrderRepository;
  let invoices: PrismaInvoiceRepository;
  let notes: PrismaAdjustmentNoteRepository;
  let refunds: PrismaRefundRepository;
  let deps: InvoicingDependencies;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    orders = new PrismaOrderRepository(db.service);
    invoices = new PrismaInvoiceRepository(db.service, ids);
    notes = new PrismaAdjustmentNoteRepository(db.service);
    refunds = new PrismaRefundRepository(db.service);
    const yes = () => Promise.resolve(true);
    deps = {
      unitOfWork: db.unitOfWork,
      orders,
      invoices,
      notes,
      refunds,
      gate: { isSwitchedOn: () => true, isOpen: yes, notesAreOpen: yes },
      limits: { buyerNamedFrom: () => Promise.resolve(1n) },
      people: {
        sellerOf: () =>
          Promise.resolve({
            legalName: 'Al Noor Pty Ltd',
            storeName: 'Al Noor',
            taxNumber: { scheme: 'abn', number: '51 824 753 556' },
          }),
        buyerNameOf: () => Promise.resolve('Maryam Rahimi'),
      },
      cipher: new SubjectKeyInvoicePartiesCipher(
        new NodeSubjectKeyService(
          new PrismaSubjectKeyStore(db.service, db.unitOfWork),
          new LocalKeyWrapper({ nodeEnv: 'test', nodeEnvExplicit: true }),
          clock,
        ),
      ),
      labels: new FakeLabels(),
      sellerZones: new FakeSellerZones(),
      shipTo: new FakeShipToCipher(),
      ids,
      clock,
    };
  });
  afterAll(async () => {
    await owner.end();
    await db.close();
  });

  const inUnit = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unreachable');
    return result.value;
  };

  /** An order of one seller with its open task: per line 3 units of 11.00 (1100), registered seller. */
  async function due(sellerId: Id<'Seller'>, lineCount = 1) {
    const goods = 3300n;
    const tax = inclusive ? 300n : 495n;
    const total = (inclusive ? goods : goods + tax) * BigInt(lineCount);
    const [orderId, sellerOrderId, lineId] = [
      ids.next<'Order'>(),
      ids.next<'SellerOrder'>(),
      ids.next<'OrderLine'>(),
    ];
    const line = () => ({
      id: lineId,
      sellerOrderId,
      offerId: ids.next<'Offer'>(),
      variantId: ids.next<'Variant'>(),
      quantity: 3,
      unitPrice: money(1100n, currency),
      lineAmount: goods,
      discountAmount: 0n,
      discountSellerShare: 0n,
      discountPlatformShare: 0n,
      taxInclusive: inclusive,
      reservationLineId: ids.next<'ReservationLine'>(),
      commissionRateBps: 1500,
      commissionRateReason: 'standard' as const,
      exclusiveSeller: false,
      taxRateBps: inclusive ? 1000 : 1500,
      taxAmount: tax,
      taxCategoryCode: inclusive ? 'taxable' : 'zz_standard',
    });
    const more = Array.from({ length: lineCount - 1 }, () => ({
      ...line(),
      id: ids.next<'OrderLine'>(),
    }));
    const order: OrderState = {
      id: orderId,
      reference: testReference(),
      marketId: market.marketId,
      accountId: ids.next<'Account'>(),
      status: 'confirmed',
      cancelReason: null,
      paymentState: 'captured',
      total: money(total, currency),
      reservationId: ids.next<'Reservation'>(),
      stripeIdempotencyKey: `checkout-${orderId}`,
      stripePaymentIntentId: `pi_${orderId}`,
      paymentExpiresAt: T0.add({ minutes: 30 }),
      createdAt: T0,
      confirmedAt: T0,
      cancelledAt: null,
      version: 1,
      taxStrategyId: null,
      shipToSealed: null,
      platformRegistered: null,
      platformRegistrationPeriodId: null,
      sellerOrders: [
        {
          id: sellerOrderId,
          sellerId,
          position: 1,
          subtotal: goods * BigInt(lineCount),
          shipping: 0n,
          discount: 0n,
          shippingDiscount: 0n,
          freeDeliveryReason: null,
          shippingTaxRateBps: null,
          shippingTax: null,
          shippingTaxInclusive: null,
          sellerRegistered: true,
          registrationPeriodId: ids.next<'TaxRegistrationPeriod'>(),
          total,
          fulfilment: 'to-ship',
          carrier: null,
          trackingRef: null,
          shippedAt: null,
          deliveredAt: null,
          inventoryRecordedAt: null,
          cancelledAt: null,
          ledgerState: 'pending',
          deliveryMethod: 'instant',
          deliveryWindow: null,
          readyAt: null,
          readyPrepMinutes: null,
          acceptedAt: null,
          acceptBy: null,
          acceptTargetAt: null,
          readyDeadlineAt: null,
          collectDeadlineAt: null,
          cancelKind: null,
          rejectReason: null,
          deliveryAttention: null,
          buyerFirst: null,
          deliveryQuote: null,
        },
      ],
      lines: [line(), ...more],
    };
    for (const { offerId, variantId } of order.lines) {
      (deps.labels as FakeLabels).units.set(`${offerId}:${variantId}`, {
        productName: 'Olive oil',
        variantLabel: '500 ml',
        categoryId: null,
        productId: ids.next<'Product'>(),
        primaryImageId: null,
      });
    }
    await inUnit(market, () => orders.insert(market, order));
    expect(await planInvoices(deps, context, { orderId })).toEqual(ok({ planned: 1 }));
    return { orderId, sellerOrderId, lineId };
  }
  const issue = () => issueInvoices(deps, context);
  const numbersOf = async (sellerId: Id<'Seller'>) =>
    (
      await owner.query<{ document_number: string }>(
        'SELECT document_number FROM ordering.invoices WHERE seller_id = $1 ORDER BY sequence_number',
        [sellerId],
      )
    ).rows.map((row) => row.document_number);

  it('stores an invoice whole, its names sealed, and shows it to no other Market or shop', async () => {
    const sellerId = ids.next<'Seller'>();
    const { orderId, sellerOrderId, lineId } = await due(sellerId);
    expect(await issue()).toMatchObject({ value: { issued: 1, failed: [] } });

    const [stored] = await inUnit(market, () => invoices.listOfOrder(market, orderId));
    expect(stored).toMatchObject({
      sellerOrderId,
      kind: 'tax-document',
      documentNumber: 'INV-000001',
      gross: inclusive ? 3300n : 3795n,
      tax: inclusive ? 300n : 495n,
      lines: [{ orderLineId: lineId, position: 1, productName: 'Olive oil', quantity: 3 }],
    });
    expect(stored!.partiesSealed).not.toMatch(/Noor|Maryam|51/);
    await expect(
      inUnit(market, () => deps.cipher.open(market, stored!.id, stored!.partiesSealed)),
    ).resolves.toEqual({
      seller: {
        legalName: 'Al Noor Pty Ltd',
        storeName: 'Al Noor',
        taxNumber: { scheme: 'abn', number: '51 824 753 556' },
      },
      buyerName: 'Maryam Rahimi',
    });
    expect(await inUnit(other, () => invoices.listOfOrder(other, orderId))).toEqual([]);
    const ofShop = (id: Id<'Seller'>) =>
      inUnit(market, () => invoices.findOfSellerOrder(market, sellerOrderId, id));
    expect((await ofShop(sellerId))?.id).toBe(stored!.id);
    expect(await ofShop(ids.next<'Seller'>())).toBeNull();
  });

  it('numbers without a gap or a double when two workers take the same tasks', async () => {
    const sellerId = ids.next<'Seller'>();
    for (let n = 0; n < 6; n += 1) await due(sellerId);
    const runs = await Promise.all([issue(), issue(), issue()]);
    expect(runs.flatMap((run) => (run.ok ? run.value.failed : []))).toEqual([]);
    expect(runs.reduce((sum, run) => sum + (run.ok ? run.value.issued : 0), 0)).toBe(6);
    expect(await numbersOf(sellerId)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `INV-00000${n}`));
  });

  it('gives the number back when the invoice cannot be written, and tries again later', async () => {
    const sellerId = ids.next<'Seller'>();
    const { sellerOrderId } = await due(sellerId);
    const failing = Object.create(invoices) as PrismaInvoiceRepository;
    failing.issue = async (at: MarketContext, invoice: Invoice) => {
      await invoices.issue(at, invoice);
      throw new Error('the connection is lost');
    };
    expect(await issueInvoices({ ...deps, invoices: failing }, context)).toMatchObject({
      value: { issued: 0, failed: [{ sellerOrderId, code: 'ordering.invoice.unavailable' }] },
    });
    expect(await numbersOf(sellerId)).toEqual([]);
    expect(await issue()).toMatchObject({ value: { issued: 0, failed: [] } });
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
    expect(await issue()).toMatchObject({ value: { issued: 1 } });
    expect(await numbersOf(sellerId)).toEqual(['INV-000001']);
  });

  it('commits no number without its invoice', async () => {
    const sellerId = ids.next<'Seller'>();
    await expect(
      inUnit(market, () => invoices.nextNumber(market, sellerId, 'invoice')),
    ).rejects.toThrow();
    const left = await owner.query(
      'SELECT 1 FROM ordering.invoice_sequences WHERE seller_id = $1',
      [sellerId],
    );
    expect(left.rowCount).toBe(0);
  });

  it('lets nobody change, remove or renumber what was issued', async () => {
    const sellerId = ids.next<'Seller'>();
    const { sellerOrderId } = await due(sellerId);
    await issue();
    const refused = async (text: string, values: unknown[] = [sellerId]) => {
      await expect(owner.query(text, values)).rejects.toMatchObject({ code: '23001' });
    };
    await refused("UPDATE ordering.invoices SET kind = 'plain-document' WHERE seller_id = $1");
    await refused('DELETE FROM ordering.invoices WHERE seller_id = $1');
    const ofOrder = [sellerOrderId];
    await refused(
      "UPDATE ordering.invoice_lines SET product_name = 'x' WHERE seller_order_id = $1",
      ofOrder,
    );
    await refused('DELETE FROM ordering.invoice_lines WHERE seller_order_id = $1', ofOrder);
    await refused(
      'UPDATE ordering.invoice_sequences SET last_number = last_number + 2 WHERE seller_id = $1',
    );
    await refused(
      'UPDATE ordering.invoice_sequences SET last_number = last_number + 1 WHERE seller_id = $1',
    );
    await refused('DELETE FROM ordering.invoice_sequences WHERE seller_id = $1');
    await refused("UPDATE ordering.invoice_tasks SET state = 'pending' WHERE seller_id = $1");
  });

  it('marks no task issued without its invoice', async () => {
    const { sellerOrderId } = await due(ids.next<'Seller'>());
    await expect(
      owner.query("UPDATE ordering.invoice_tasks SET state = 'issued' WHERE seller_order_id = $1", [
        sellerOrderId,
      ]),
    ).rejects.toMatchObject({ code: '23001' });
    await issue();
  });

  it('ends a task without an invoice only for a cancelled seller order, and never swaps its names', async () => {
    const { sellerOrderId } = await due(ids.next<'Seller'>());
    await expect(inUnit(market, () => invoices.dropTask(market, sellerOrderId))).rejects.toThrow();
    await expect(
      owner.query(
        "UPDATE ordering.invoice_tasks SET facts_sealed = 'x' WHERE seller_order_id = $1",
        [sellerOrderId],
      ),
    ).rejects.toMatchObject({ code: '23001' });
    const task = async () =>
      (
        await owner.query<{ state: string; facts_sealed: string | null }>(
          'SELECT state, facts_sealed FROM ordering.invoice_tasks WHERE seller_order_id = $1',
          [sellerOrderId],
        )
      ).rows;
    expect(await task()).toMatchObject([{ state: 'pending' }]);
    expect(await issue()).toMatchObject({ value: { issued: 1 } });
    expect(await task()).toEqual([{ state: 'issued', facts_sealed: null }]);
  });

  it('plans one task and one key when the event comes twice', async () => {
    const { orderId, sellerOrderId } = await due(ids.next<'Seller'>());
    const keys = async () => (await owner.query('SELECT 1 FROM platform.subject_keys')).rowCount;
    const before = await keys();
    expect(await planInvoices(deps, context, { orderId })).toEqual(ok({ planned: 0 }));
    expect(await keys()).toBe(before);
    const tasks = await owner.query<{ facts_sealed: string }>(
      'SELECT facts_sealed FROM ordering.invoice_tasks WHERE seller_order_id = $1',
      [sellerOrderId],
    );
    expect(tasks.rows).toHaveLength(1);
    expect(tasks.rows[0]!.facts_sealed).not.toMatch(/Maryam|Olive/);
    await issue();
  });

  it('closes the task of a cancelled seller order without a number', async () => {
    const sellerId = ids.next<'Seller'>();
    const { sellerOrderId } = await due(sellerId);
    await owner.query(
      "UPDATE ordering.seller_orders SET cancelled_at = $2, cancel_kind = 'admin' WHERE id = $1",
      [sellerOrderId, T0.toString()],
    );
    expect(await issue()).toMatchObject({ value: { issued: 0, failed: [] } });
    const { rows } = await owner.query(
      'SELECT state, facts_sealed FROM ordering.invoice_tasks WHERE seller_order_id = $1',
      [sellerOrderId],
    );
    expect(rows).toEqual([{ state: 'not-needed', facts_sealed: null }]);
    expect(await numbersOf(sellerId)).toEqual([]);
  });

  it('refuses an invoice without one of the lines of its seller order', async () => {
    const sellerId = ids.next<'Seller'>();
    await due(sellerId, 2);
    const none = Object.create(invoices) as PrismaInvoiceRepository;
    // The sums are those of the one line that is left: only the count tells.
    none.issue = (at: MarketContext, invoice: Invoice) => {
      const [first] = invoice.lines;
      return invoices.issue(at, {
        ...invoice,
        gross: first!.gross,
        tax: first!.tax,
        lines: [first!],
      });
    };
    expect(await issueInvoices({ ...deps, invoices: none }, context)).toMatchObject({
      value: { issued: 0 },
    });
    expect(await numbersOf(sellerId)).toEqual([]);
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
    await issue();
  });

  it('refuses an invoice that differs from its lines', async () => {
    const sellerId = ids.next<'Seller'>();
    await due(sellerId);
    const wrong = Object.create(invoices) as PrismaInvoiceRepository;
    wrong.issue = (at: MarketContext, invoice: Invoice) =>
      invoices.issue(at, { ...invoice, gross: invoice.gross + 1n });
    expect(await issueInvoices({ ...deps, invoices: wrong }, context)).toMatchObject({
      value: { issued: 0 },
    });
    expect(await numbersOf(sellerId)).toEqual([]);
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
    await issue();
  });

  describe('the notes of refunds', () => {
    const unit = inclusive ? { gross: 1100n, tax: 100n } : { gross: 1265n, tax: 165n };
    /** A refund of one of the 3 units that Stripe confirmed, after `before` others. */
    async function refund(
      order: { orderId: Id<'Order'>; sellerOrderId: Id<'SellerOrder'>; lineId: Id<'OrderLine'> },
      sellerId: Id<'Seller'>,
      before = 0,
    ): Promise<Id<'Refund'>> {
      const id = ids.next<'Refund'>();
      const refund: Refund = {
        id,
        orderId: order.orderId,
        sellerOrderId: order.sellerOrderId,
        sellerId,
        currency,
        ...unit,
        credit: 0n,
        shipping: null,
        reason: 'damaged',
        lossBearer: 'seller',
        lossReasonCode: null,
        actor: { population: 'admin', accountId: ids.next<'Account'>() },
        state: 'pending',
        stripeIdempotencyKey: `refund-${id}`,
        stripeRefundId: null,
        cardSettledAt: null,
        attempts: 0,
        requestedAt: T0,
        settledAt: null,
        lines: [
          {
            orderLineId: order.lineId,
            quantity: 1,
            lineQuantity: 3,
            unitsBefore: before,
            ...unit,
            taxRateBps: inclusive ? 1000 : 1500,
            taxInclusive: inclusive,
          },
        ],
      };
      const taken = unit.gross * BigInt(before);
      expect(await inUnit(market, () => refunds.reserve(market, refund, taken))).toBe('saved');
      const note = { id: ids.next<'CreditNote'>(), issuedAt: T0 };
      await inUnit(market, () =>
        refunds.markSucceeded(market, refund, `re_${id.replaceAll('-', '')}`, note),
      );
      return id;
    }
    const plan = ({ sellerOrderId }: { sellerOrderId: Id<'SellerOrder'> }) =>
      planAdjustmentNotes(deps, context, { sellerOrderId });
    const issueNotes = (over: Partial<InvoicingDependencies> = {}) =>
      issueAdjustmentNotes({ ...deps, ...over }, context);
    const notesOf = async (sellerId: Id<'Seller'>) =>
      (
        await owner.query<{ document_number: string }>(
          'SELECT document_number FROM ordering.adjustment_notes WHERE seller_id = $1 ORDER BY sequence_number',
          [sellerId],
        )
      ).rows.map((row) => row.document_number);

    it('numbers the notes of a seller in a series of their own, once each, and shows them whole', async () => {
      const sellerId = ids.next<'Seller'>();
      const order = await due(sellerId);
      await issue();
      const first = await refund(order, sellerId);
      expect(await plan(order)).toEqual(ok({ planned: 1 }));
      expect(await plan(order)).toEqual(ok({ planned: 0 }));
      for (const before of [1, 2]) {
        await refund(order, sellerId, before);
        await plan(order);
      }
      const runs = await Promise.all([issueNotes(), issueNotes()]);
      expect(runs.flatMap((run) => (run.ok ? run.value.failed : []))).toEqual([]);
      expect(await notesOf(sellerId)).toEqual(['ADJ-000001', 'ADJ-000002', 'ADJ-000003']);
      expect(await numbersOf(sellerId)).toEqual(['INV-000001']);

      const [invoice] = await inUnit(market, () => invoices.listOfOrder(market, order.orderId));
      const read = await inUnit(market, () => notes.listOfInvoices(market, [invoice!.id]));
      expect(read).toHaveLength(3);
      expect(read.find((note) => note.refundId === first)).toMatchObject({
        ...unit,
        platformPaid: 0n,
        delivery: 0n,
        zone: invoice!.zone,
        lines: [{ orderLineId: order.lineId, quantity: 1, ...unit }],
      });
      expect(await inUnit(other, () => notes.listOfInvoices(other, [invoice!.id]))).toEqual([]);
    });

    it('waits for the invoice, whose unit plans the notes of the refunds before it', async () => {
      const sellerId = ids.next<'Seller'>();
      const order = await due(sellerId);
      await refund(order, sellerId);
      expect(await issueNotes()).toMatchObject({ value: { issued: 0, failed: [] } });
      await issue();
      expect(await issueNotes()).toMatchObject({ value: { issued: 1, failed: [] } });
      expect(await notesOf(sellerId)).toEqual(['ADJ-000001']);
    });

    it('closes the task of a sale cancelled before its invoice', async () => {
      const sellerId = ids.next<'Seller'>();
      const order = await due(sellerId);
      const refundId = await refund(order, sellerId);
      await plan(order);
      await expect(inUnit(market, () => notes.dropTask(market, refundId))).rejects.toThrow();
      await owner.query(
        "UPDATE ordering.seller_orders SET cancelled_at = $2, cancel_kind = 'admin' WHERE id = $1",
        [order.sellerOrderId, T0.toString()],
      );
      await issue();
      expect(await issueNotes()).toMatchObject({ value: { issued: 0, failed: [] } });
      const { rows } = await owner.query(
        'SELECT state FROM ordering.adjustment_note_tasks WHERE refund_id = $1',
        [refundId],
      );
      expect(rows).toEqual([{ state: 'not-needed' }]);
      expect(await notesOf(sellerId)).toEqual([]);
    });

    it.each<[string, (note: AdjustmentNote) => AdjustmentNote]>([
      ['whose sum differs from its lines', (note) => ({ ...note, gross: note.gross + 1n })],
      [
        'whose line differs from the refund',
        (note) => ({
          ...note,
          tax: 0n,
          lines: note.lines.map((line) => ({ ...line, tax: 0n })),
        }),
      ],
      ['without a line of the refund', (note) => ({ ...note, gross: 0n, tax: 0n, lines: [] })],
    ])('refuses a note %s, and gives its number back', async (_name, change) => {
      const sellerId = ids.next<'Seller'>();
      const order = await due(sellerId);
      await issue();
      const refundId = await refund(order, sellerId);
      await plan(order);
      const wrong = Object.create(notes) as PrismaAdjustmentNoteRepository;
      wrong.issue = (at: MarketContext, note: AdjustmentNote) => notes.issue(at, change(note));
      expect(await issueNotes({ notes: wrong })).toMatchObject({
        value: {
          issued: 0,
          failed: [{ refundId, code: 'ordering.adjustment-note.unavailable' }],
        },
      });
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      expect(await issueNotes()).toMatchObject({ value: { issued: 1 } });
      expect(await notesOf(sellerId)).toEqual(['ADJ-000001']);
    });

    it('lets nobody change, remove or renumber a note, or end its task without one', async () => {
      const sellerId = ids.next<'Seller'>();
      const order = await due(sellerId);
      await issue();
      const refundId = await refund(order, sellerId);
      await plan(order);
      const refused = async (text: string) => {
        await expect(owner.query(text, [refundId])).rejects.toMatchObject({ code: '23001' });
      };
      const endTask =
        "UPDATE ordering.adjustment_note_tasks SET state = 'issued' WHERE refund_id = $1";
      await refused(endTask);
      await issueNotes();
      await refused(
        "UPDATE ordering.adjustment_note_tasks SET state = 'pending' WHERE refund_id = $1",
      );
      await refused('UPDATE ordering.adjustment_notes SET tax_amount = 0 WHERE refund_id = $1');
      await refused('DELETE FROM ordering.adjustment_notes WHERE refund_id = $1');
      await refused('UPDATE ordering.adjustment_note_lines SET quantity = 2 WHERE refund_id = $1');
      await refused('DELETE FROM ordering.adjustment_note_lines WHERE refund_id = $1');
      await expect(
        inUnit(market, () => invoices.nextNumber(market, sellerId, 'adjustment')),
      ).rejects.toThrow();
    });
  });
});
