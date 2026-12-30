import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  issueCommissionInvoices,
  issueCommissionNotes,
  type CommissionDocumentDependencies,
} from '../../src/modules/commission-payouts/application/commission-document-flow';
import {
  isCredit,
  LEDGER_KINDS,
  type LedgerKind,
} from '../../src/modules/commission-payouts/domain/ledger';
import { openPayout, type PayoutItem } from '../../src/modules/commission-payouts/domain/payout';
import { PrismaCommissionDocumentRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-document.repository';
import { PrismaCommissionPostingReader } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-posting.reader';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaPayoutCursorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-cursor.repository';
import { PrismaPayoutRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout.repository';
import { SubjectKeyCommissionDocumentCipher } from '../../src/modules/commission-payouts/infrastructure/subject-key-commission-document-cipher';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { commissionOutsideStatement } from '../../src/platform/persistence/named-statements';
import { PrismaSubjectKeyStore } from '../../src/platform/persistence/prisma-subject-key-store';
import { LocalKeyWrapper } from '../../src/platform/subject-keys/local-key-wrapper';
import { NodeSubjectKeyService } from '../../src/platform/subject-keys/node-subject-key-service';
import { TEST_MARKETS } from '../support/test-config';
import { migrationSql } from './migration-support';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Mondapac's commission invoices and their notes on PostgreSQL (tax 3.5), as the application role, on both
// Market fixtures: each posting on one document whatever races, numbers without a gap, the names
// sealed, and guards that hold a document to the ledger. The rules: commission-document-flow.spec.ts.

const T0 = Temporal.Instant.from('2026-12-27T15:30:00Z');
const RESTRICT = '23001';
const CHECK = '23514';
const UNIQUE = '23505';
const NO_PRIVILEGE = '42501';

describe.each(TEST_MARKETS)('commission documents in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const taxBps = code === 'AU' ? 1000 : 800;
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const context: CallContext = testCallContext(market, 'system');
  let db: Persistence;
  let owner: Client;
  let app: Client;
  let documents: PrismaCommissionDocumentRepository;
  let payouts: PrismaPayoutRepository;
  let cursors: PrismaPayoutCursorRepository;
  let ledger: PrismaLedgerRepository;
  let rule: { returnedCommission: 'own-document' | 'next-invoice'; maxWaitDays: number };
  let deps: CommissionDocumentDependencies;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    app = new Client({ connectionString: testDatabaseUrl() });
    await owner.connect();
    await app.connect();
    documents = new PrismaCommissionDocumentRepository(db.service);
    payouts = new PrismaPayoutRepository(db.service);
    cursors = new PrismaPayoutCursorRepository(db.service);
    ledger = new PrismaLedgerRepository(db.service);
    const party = (legalName: string, number: string) =>
      Promise.resolve({ legalName, businessNumber: { scheme: 'abn', number } });
    const keys = new NodeSubjectKeyService(
      new PrismaSubjectKeyStore(db.service, db.unitOfWork),
      new LocalKeyWrapper({ nodeEnv: 'test', nodeEnvExplicit: true }),
      clock,
    );
    deps = {
      unitOfWork: db.unitOfWork,
      ...{ payouts, cursors, documents, ids, clock },
      postings: new PrismaCommissionPostingReader(db.service),
      gate: {
        invoicesAreOpen: () => Promise.resolve(true),
        notesAreOpen: () => Promise.resolve(true),
      },
      rule: { inForce: () => Promise.resolve({ ...rule, versionId: null }) },
      people: {
        issuer: () => party('Mondapac Pty Ltd', '53 004 085 616'),
        seller: () => party('Al Noor Pty Ltd', '51 824 753 556'),
      },
      cipher: new SubjectKeyCommissionDocumentCipher(keys),
      access: {
        zones: (_c, sellerIds) =>
          Promise.resolve(new Map(sellerIds.map((id) => [id, { zone: 'Asia/Tokyo' } as never]))),
      },
    };
  });
  beforeEach(() => {
    rule = { returnedCommission: 'own-document', maxWaitDays: 28 };
  });
  afterAll(async () => {
    await owner.end();
    await app.end();
    await db.close();
  });

  const inUnit = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unreachable');
    return result.value;
  };
  interface Order {
    readonly sellerId: Id<'Seller'>;
    readonly orderId: Id<'Order'>;
    readonly sellerOrderId: Id<'SellerOrder'>;
    readonly orderLineId: Id<'OrderLine'>;
  }
  type Row = readonly [LedgerKind, bigint, (readonly [number, bigint])?];
  const post = (order: Order, rows: readonly Row[], sourceId: string | null = null) => {
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    return ledger.append(
      market,
      rows.map(([kind, amount, taken]) => ({
        ...order,
        id: ids.next<'LedgerEntry'>(),
        ...(kind === 'dispute-debit' ? { orderLineId: null } : {}),
        ...{ kind, amount: money(amount, currency) },
        ...{ rateBps: taken?.[0] ?? null, baseAmount: taken?.[1] ?? null },
        sourceId: sourceId as Id<'Refund'> | null,
        ...{ occurredAt: clock.now(), recordedAt: clock.now() },
      })),
    );
  };
  const shareOf = (goods: bigint) => {
    const commission = (goods * 1500n) / 10_000n;
    return { commission, tax: (commission * BigInt(taxBps) + 5000n) / 10_000n };
  };
  const seller = async (): Promise<Id<'Seller'>> => {
    const sellerId = ids.next<'Seller'>();
    await inUnit(market, () => cursors.ensure(market, sellerId, clock.now()));
    return sellerId;
  };
  const sale = async (sellerId: Id<'Seller'>, goods: bigint, taxed = true): Promise<Order> => {
    const order = {
      sellerId,
      orderId: ids.next<'Order'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      orderLineId: ids.next<'OrderLine'>(),
    };
    const { commission, tax } = shareOf(goods);
    await inUnit(market, () =>
      post(order, [
        ['sale', goods],
        ['commission', commission, [1500, goods]],
        ...(taxed ? ([['commission-tax', tax, [taxBps, commission]]] as const) : []),
      ]),
    );
    return order;
  };
  /** A refund with the task it owes, in one unit as the ledger flow writes them. */
  const refund = async (order: Order, goods: bigint): Promise<Id<'Refund'>> => {
    const refundId = ids.next<'Refund'>();
    const { commission, tax } = shareOf(goods);
    await inUnit(market, async () => {
      await post(
        order,
        [
          ['refund-sale', goods],
          ['refund-commission', commission, [1500, goods]],
          ['refund-commission-tax', tax, [taxBps, commission]],
        ],
        refundId,
      );
      await documents.oweReturn(market, { ...order, refundId }, clock.now());
    });
    return refundId;
  };
  /** A final payout (all of it kept against a debt) of the orders as they are worth now. */
  const payOut = async (orders: readonly Order[]) => {
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    const { sellerId } = orders[0]!;
    return inUnit(market, async () => {
      const items: PayoutItem[] = [];
      for (const { sellerOrderId } of orders) {
        const rows = await ledger.listSellerOrder(market, sellerOrderId);
        const amount = rows.reduce(
          (sum, row) => sum + (isCredit(row.kind) ? row.amount.amount : -row.amount.amount),
          0n,
        );
        items.push({ sellerOrderId, amount });
      }
      const payout = openPayout({
        ...{ id: ids.next<'Payout'>(), sellerId, currency, items },
        netted: items.reduce((sum, { amount }) => sum + amount, 0n),
        ...{ approvalMode: 'AUTO', firstPayout: false, minimum: 1n },
        ...{ slotAt: clock.now(), now: clock.now() },
      });
      await payouts.insert(market, payout, items);
      await documents.oweInvoice(market, payout, clock.now());
      return payout;
    });
  };
  const later = () => clock.advance(Temporal.Duration.from({ seconds: 1 }));
  const invoices = async (over: Partial<CommissionDocumentDependencies> = {}) => {
    later();
    const run = await issueCommissionInvoices({ ...deps, ...over }, context);
    if (!run.ok) throw new Error('never');
    return run.value;
  };
  const notes = async () => {
    later();
    const run = await issueCommissionNotes(deps, context);
    if (!run.ok) throw new Error('never');
    return run.value;
  };
  const rowsOf = async (sellerId: Id<'Seller'>) =>
    (
      await owner.query<{ number: string; order: string; refund: string | null; basis: string }>(
        `SELECT d.document_number AS number, l.seller_order_id AS "order", l.refund_id AS refund, l.basis
           FROM commission_payouts.commission_documents AS d
           JOIN commission_payouts.commission_document_lines AS l ON l.document_id = d.id
          WHERE d.seller_id = $1 ORDER BY d.kind DESC, d.sequence_number, l.position`,
        [sellerId],
      )
    ).rows;
  /** The number without the random code of the series. */
  const short = (number: string) => number.replace(/-[2-9A-HJKMNP-Z]{5}-/, '-');
  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );

  it('issues the invoice of a payout with what the ledger says, sealed, in its own Market', async () => {
    const sellerId = await seller();
    const order = await sale(sellerId, 3_330n);
    const untaxed = await sale(sellerId, 1_000n, false);
    const back = await refund(order, 1_000n);
    const payout = await payOut([order, untaxed]);

    expect((await invoices()).failed).toEqual([]);

    const stored = await inUnit(market, () => documents.findOfPayout(market, payout));
    expect(stored).toMatchObject({
      ...{ kind: 'invoice', sellerId, currency, payoutId: payout.id, zone: 'Asia/Tokyo' },
      ...{ charged: shareOf(3_330n), returned: shareOf(1_000n) },
      issuedOn: clock.now().toZonedDateTimeISO('Asia/Tokyo').toPlainDate(),
    });
    expect(stored!.documentNumber).toMatch(/^COM-[2-9A-HJKMNP-Z]{5}-000001$/);
    expect(await rowsOf(sellerId)).toMatchObject([
      { order: order.sellerOrderId, refund: null, basis: 'payout' },
      { order: order.sellerOrderId, refund: back, basis: 'payout' },
    ]);
    expect(await inUnit(market, () => documents.groupsOf(market, stored!.id))).toEqual([
      expect.objectContaining({ kind: 'charge', base: 3_330n, ...shareOf(3_330n), postings: 1 }),
      expect.objectContaining({ kind: 'return', base: 1_000n, ...shareOf(1_000n), postings: 1 }),
    ]);
    expect(stored!.partiesSealed).not.toMatch(/Noor|Mondapac/);
    const open = (at: MarketContext) =>
      inUnit(at, () => deps.cipher.open(at, stored!.id, stored!.partiesSealed));
    expect(await open(market)).toMatchObject({ recipient: { legalName: 'Al Noor Pty Ltd' } });
    expect(await inUnit(other, () => documents.findOfPayout(other, payout))).toBeNull();
    // Nor to another seller of the same Market.
    const stranger = { ...payout, sellerId: ids.next<'Seller'>() };
    expect(await inUnit(market, () => documents.findOfPayout(market, stranger))).toBeNull();
  });

  it('puts each posting on one document when three workers run and refunds come in', async () => {
    const sellerId = await seller();
    const orders = [
      await sale(sellerId, 10_000n),
      await sale(sellerId, 20_000n),
      await sale(sellerId, 30_000n),
    ];
    for (const order of orders) await payOut([order]);
    const refunds = orders.map((order) => refund(order, 1_000n));
    const runs = await Promise.all([invoices(), invoices(), notes(), invoices()]);
    await Promise.all(refunds);
    expect(runs.flatMap(({ stuck }) => stuck)).toEqual([]);
    // A lost race is tried again a minute later at the earliest.
    clock.advance(Temporal.Duration.from({ minutes: 2 }));
    await invoices();
    await notes();
    const rows = await rowsOf(sellerId);
    const postings = rows.map((row) => `${row.order}|${row.refund ?? ''}`);
    expect(new Set(postings).size).toBe(6);
    expect(postings).toHaveLength(6);
    const numbers = [...new Set(rows.map(({ number }) => number))];
    // One code per seller and series, and no gap in either.
    expect(numbers.map(short).filter((n) => n.startsWith('COM'))).toEqual([
      ...['COM-000001', 'COM-000002', 'COM-000003'],
    ]);
    expect(new Set(numbers.map((n) => n.slice(0, 9))).size).toBeLessThanOrEqual(2);
  });

  it('writes a note for a later refund, or takes it off the next invoice, as the rule says', async () => {
    const sellerId = await seller();
    const order = await sale(sellerId, 10_000n);
    const first = await payOut([order]);
    await invoices();
    const noted = await refund(order, 1_000n);
    await notes();
    rule = { returnedCommission: 'next-invoice', maxWaitDays: 28 };
    const waiting = await refund(order, 2_000n);
    await notes();
    await payOut([await sale(sellerId, 5_000n)]);
    await invoices();
    expect(
      (await rowsOf(sellerId)).map((row) => [short(row.number), row.refund, row.basis]),
    ).toEqual([
      ['COM-000001', null, 'payout'],
      ['COM-000002', null, 'payout'],
      ['COM-000002', waiting, 'earlier'],
      ['CMA-000001', noted, 'earlier'],
    ]);
    const invoice = await inUnit(market, () => documents.findOfPayout(market, first));
    const { notes: found, count } = await inUnit(market, () =>
      documents.notesOf(market, invoice!.id, 50),
    );
    expect({ count, refunds: found.map(({ refundId }) => refundId) }).toEqual({
      ...{ count: 1, refunds: [noted] },
    });
    expect(found[0]!.sellerOrderId).toBe(order.sellerOrderId);

    // Older than the longest wait: a note of its own.
    const late = await refund(order, 500n);
    clock.advance(Temporal.Duration.from({ hours: 29 * 24 }));
    await notes();
    expect((await rowsOf(sellerId)).at(-1)).toMatchObject({ refund: late, basis: 'earlier' });
  });

  it('bills the commission of an order no payout will take', async () => {
    const sellerId = await seller();
    const lost = await sale(sellerId, 10_000n);
    await inUnit(market, () => post(lost, [['dispute-debit', 10_000n]], ids.next<'Dispute'>()));
    const paid = await sale(sellerId, 10_000n);
    await payOut([paid]);
    await invoices();
    expect((await rowsOf(sellerId)).map(({ order, basis }) => [order, basis])).toEqual([
      [paid.sellerOrderId, 'payout'],
      [lost.sellerOrderId, 'outside'],
    ]);
  });

  it('names only orders that bring no money, carry the tax, and are in no payout and on no invoice', async () => {
    const reader = new PrismaCommissionPostingReader(db.service);
    const outside = (sellerId: Id<'Seller'>, target = market) =>
      inUnit(target, () => reader.ordersOutsidePayouts(target, sellerId, currency));
    const sellerId = await seller();
    const lose = async (order: Order, amount: bigint) => {
      await inUnit(market, () => post(order, [['dispute-debit', amount]], ids.next<'Dispute'>()));
      return order;
    };
    // Every kind that takes from the balance counts as one: worth 1 more than nothing, it is not named.
    const kept = await lose(await sale(sellerId, 10_000n), 8_349n);
    const lost = await lose(await sale(sellerId, 10_000n), 10_000n);
    await lose(await sale(sellerId, 10_000n, false), 10_000n);
    const refunded = await sale(sellerId, 10_000n);
    await refund(refunded, 10_000n);
    await lose(await sale(await seller(), 10_000n), 10_000n);
    expect(await outside(sellerId)).toEqual([lost.sellerOrderId]);
    expect(await outside(sellerId, other)).toEqual([]);
    // It goes on the invoice of the next payout, and is not named again.
    await payOut([kept]);
    expect(await outside(sellerId)).toEqual([lost.sellerOrderId]);
    await invoices();
    expect(await outside(sellerId)).toEqual([]);
  });

  it('takes from the balance in SQL exactly the kinds that the ledger does', () => {
    const { sql } = commissionOutsideStatement(market, { sellerId: '', currency, limit: 1 });
    const debits = /e\.kind IN \(([^)]*)\)\s+THEN -e\.amount/.exec(sql)![1]!.match(/[a-z-]+/g);
    expect(new Set(debits)).toEqual(new Set(LEDGER_KINDS.filter((kind) => !isCredit(kind))));
  });

  it('leaves the version of the payout schedule alone, so a payout run in between goes on', async () => {
    const sellerId = await seller();
    const payout = await payOut([await sale(sellerId, 10_000n)]);
    const before = await inUnit(market, () => cursors.find(market, sellerId));
    await invoices();
    expect(await inUnit(market, () => payouts.hasCommissionInvoice(market, payout.id))).toBe(true);
    expect(await inUnit(market, () => cursors.find(market, sellerId))).toEqual(before);
    expect(await inUnit(market, () => cursors.hold(market, ids.next<'Seller'>()))).toBe(false);
  });

  it('keeps the number when the document cannot be written, and tries again', async () => {
    const sellerId = await seller();
    const payout = await payOut([await sale(sellerId, 10_000n)]);
    const failing = Object.create(documents) as PrismaCommissionDocumentRepository;
    failing.issue = async (...given) => {
      await documents.issue(...given);
      throw new Error('the connection is lost');
    };
    expect((await invoices({ documents: failing })).failed).toContainEqual(
      expect.objectContaining({ subjectId: payout.id }),
    );
    expect(await rowsOf(sellerId)).toEqual([]);
    clock.advance(Temporal.Duration.from({ minutes: 2 }));
    await invoices();
    expect((await rowsOf(sellerId)).map(({ number }) => short(number))).toEqual(['COM-000001']);
    expect(
      await codeOf(inUnit(market, () => documents.nextNumber(market, sellerId, 'invoice'))),
    ).not.toBe('allowed');
  });

  describe('the guards of the database', () => {
    let sellerId: Id<'Seller'>;
    let order: Order;
    beforeAll(async () => {
      sellerId = await seller();
      order = await sale(sellerId, 10_000n);
      await payOut([order]);
      await invoices();
    });

    it('let nobody change or remove a document, its lines, its number or its task', async () => {
      for (const text of [
        'UPDATE commission_payouts.commission_documents SET charged_tax = charged_tax WHERE seller_id = $1',
        'DELETE FROM commission_payouts.commission_documents WHERE seller_id = $1',
        'DELETE FROM commission_payouts.commission_document_sequences WHERE seller_id = $1',
        'UPDATE commission_payouts.commission_document_sequences SET last_number = last_number + 2 WHERE seller_id = $1',
        'UPDATE commission_payouts.commission_document_sequences SET last_number = last_number + 1 WHERE seller_id = $1',
        'DELETE FROM commission_payouts.commission_invoice_tasks WHERE seller_id = $1',
        "UPDATE commission_payouts.commission_invoice_tasks SET state = 'pending' WHERE seller_id = $1",
      ]) {
        expect([text, await codeOf(owner.query(text, [sellerId]))]).toEqual([text, RESTRICT]);
      }
      for (const table of ['commission_documents', 'commission_document_lines']) {
        const truncate = `TRUNCATE commission_payouts.${table} CASCADE`;
        expect(await codeOf(owner.query(truncate))).toBe(RESTRICT);
        expect(await codeOf(app.query(truncate))).toBe(NO_PRIVILEGE);
        expect(await codeOf(app.query(`DELETE FROM commission_payouts.${table}`))).toBe(
          NO_PRIVILEGE,
        );
      }
    });

    it('refuse a task that ends without the document it promises, or starts closed', async () => {
      const task = await payOut([await sale(await seller(), 10_000n)]);
      const end = `UPDATE commission_payouts.commission_invoice_tasks SET state = 'issued' WHERE payout_id = $1`;
      expect(await codeOf(app.query(end, [task.id]))).toBe(RESTRICT);
      const closed = `INSERT INTO commission_payouts.commission_return_tasks
        (refund_id, market_id, tenant_id, seller_id, seller_order_id, state, next_attempt_at, created_at)
        VALUES (gen_random_uuid(), $1, $2, $3, $4, 'not-needed', now(), now())`;
      const values = [market.marketId, market.tenantId, order.sellerId, order.sellerOrderId];
      expect(await codeOf(app.query(closed, values))).toBe(RESTRICT);
      await invoices();
    });

    /** Issues a document with one part changed, through the real repository. */
    const forge = async (
      change: (given: Parameters<typeof documents.issue>) => Parameters<typeof documents.issue>,
    ) => {
      const mine = await seller();
      const payout = await payOut([await sale(mine, 10_000n)]);
      let refused: string | undefined = 'allowed';
      const forging = Object.create(documents) as PrismaCommissionDocumentRepository;
      forging.issue = (...given) =>
        given[1].payoutId === payout.id
          ? documents.issue(...change(given)).catch((error: { message: string }) => {
              refused = error.message;
              throw error;
            })
          : documents.issue(...given);
      const run = await invoices({ documents: forging });
      const failed = run.failed.some(({ subjectId }) => subjectId === payout.id);
      const kept = (await rowsOf(mine)).length;
      clock.advance(Temporal.Duration.from({ minutes: 2 }));
      await invoices();
      expect(await rowsOf(mine)).toHaveLength(1);
      return { failed, kept, refused };
    };
    it.each([
      ['another commission', { commission: 1n }],
      ['another tax', { tax: 1n }],
      ['another base', { base: 1n }],
    ])('refuse a line that differs from the ledger: %s', async (_name, change) => {
      const outcome = await forge(([m, document, lines]) => {
        const changed = lines.map((line) => ({ ...line, ...change }));
        const { commission, tax } = changed[0]!;
        return [m, { ...document, charged: { commission, tax } }, changed];
      });
      expect(outcome).toMatchObject({ failed: true, kept: 0 });
    });
    it('refuse a document that does not add up, a number of its own, and an order of another', async () => {
      const wrongTotal = await forge(([m, document, lines]) => [
        m,
        { ...document, charged: { ...document.charged, tax: document.charged.tax + 1n } },
        lines,
      ]);
      const wrongNumber = await forge(([m, document, lines]) => [
        m,
        { ...document, documentNumber: 'COM-22222-000001' },
        lines,
      ]);
      const foreign = await forge(([m, document, lines]) => [
        m,
        document,
        lines.map((line) => ({ ...line, sellerOrderId: order.sellerOrderId })),
      ]);
      for (const outcome of [wrongTotal, wrongNumber, foreign]) {
        expect(outcome).toMatchObject({ failed: true, kept: 0 });
      }
    });

    it('refuse a second line for a posting, whatever the document', async () => {
      const copy = `INSERT INTO commission_payouts.commission_document_lines
        SELECT market_id, tenant_id, document_id, position + 1, line_count, seller_order_id, order_id,
               refund_id, basis, base_amount, commission_amount, tax_amount, commission_rate_bps, tax_rate_bps
          FROM commission_payouts.commission_document_lines WHERE seller_order_id = $1`;
      // Its position is above the count of the document.
      expect(await codeOf(app.query(copy, [order.sellerOrderId]))).toBe(CHECK);
      const same = copy.replace('position + 1', 'position');
      expect(await codeOf(app.query(same, [order.sellerOrderId]))).toBe(UNIQUE);
    });

    it('keep the documents when the migration is asked to go down', async () => {
      const down = migrationSql(
        '20261225193300_commission_payouts_commission_documents',
        'down.sql',
      );
      await expect(owner.query(down)).rejects.toThrow(/commission/);
      await owner.query('ROLLBACK');
      expect(await rowsOf(sellerId)).toHaveLength(1);
    });
  });
});
