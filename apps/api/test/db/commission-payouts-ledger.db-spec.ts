import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { totalsOf, type LedgerEntry } from '../../src/modules/commission-payouts/domain/ledger';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaSellerRateRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-seller-rate.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import { insertCommissionTaxRows } from './commission-tax-rows';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The commission-payouts stores as the application role, in both Market fixtures: a seller's own
// rate (insert, update, remove), and the seller ledger (append once, page, sum), which no role may
// change or delete, the owner included. Refund reversals (package 6a): the five new kinds, the
// source id they carry, and the unique key that lets each partial refund write its own rows while
// a replay of the same refund writes none.

const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const RESTRICT = '23001';

describe.each(TEST_MARKETS)('commission-payouts stores in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  let db: Persistence;
  let rates: PrismaSellerRateRepository;
  let ledger: PrismaLedgerRepository;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    rates = new PrismaSellerRateRepository(db.service);
    ledger = new PrismaLedgerRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const code_ = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );

  /** One reversal row of a refund (or dispute) `sourceId` against an existing seller order. */
  const reversal = (
    base: LedgerEntry,
    kind: LedgerEntry['kind'],
    sourceId: Id<'Refund'> | null,
    amount: bigint,
    orderLineId: Id<'OrderLine'> | null,
    rate: { rateBps: number; baseAmount: bigint } | null = null,
  ): LedgerEntry => ({
    ...base,
    id: ids.next<'LedgerEntry'>(),
    kind,
    orderLineId,
    amount: money(amount, currency),
    rateBps: rate?.rateBps ?? null,
    baseAmount: rate?.baseAmount ?? null,
    sourceId,
  });

  /** The rows of one paid seller order: two lines and a delivery fee. */
  const factOf = (sellerId: Id<'Seller'>, recordedAt = T0) => {
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    const line1 = ids.next<'OrderLine'>();
    const line2 = ids.next<'OrderLine'>();
    const row = (
      kind: LedgerEntry['kind'],
      orderLineId: Id<'OrderLine'> | null,
      amount: bigint,
      rate: { rateBps: number; baseAmount: bigint } | null = null,
    ): LedgerEntry => ({
      id: ids.next<'LedgerEntry'>(),
      sellerId,
      orderId,
      sellerOrderId,
      orderLineId,
      kind,
      amount: money(amount, currency),
      rateBps: rate?.rateBps ?? null,
      baseAmount: rate?.baseAmount ?? null,
      sourceId: null,
      occurredAt: T0,
      recordedAt,
    });
    return [
      row('sale', line1, 1100n),
      row('commission', line1, 150n, { rateBps: 1500, baseAmount: 1000n }),
      row('sale', line2, 335n),
      row('commission', line2, 46n, { rateBps: 1500, baseAmount: 305n }),
      row('shipping', null, 500n),
    ];
  };

  it("inserts a seller's rate, updates it, removes it, and never reads across Markets", async () => {
    const sellerId = ids.next<'Seller'>();
    const by = ids.next<'Account'>();
    const save = (rateBps: number, at: Temporal.Instant) =>
      value(market, () => rates.save(market, { sellerId, rateBps, updatedAt: at, updatedBy: by }));

    expect(await value(market, () => rates.find(market, sellerId))).toBeNull();
    await save(1000, T0);
    await save(2500, T0.add({ hours: 1 }));
    const read = await value(market, () => rates.find(market, sellerId));
    expect(read?.rateBps).toBe(2500);
    expect(read?.updatedAt.toString()).toBe(T0.add({ hours: 1 }).toString());
    expect(await value(market, () => rates.findMany(market, [sellerId, ids.next()]))).toHaveLength(
      1,
    );
    expect(await value(other, () => rates.find(other, sellerId))).toBeNull();
    // The locking read answers the stored row, and null for a seller without one.
    expect(await value(market, () => rates.findForUpdate(market, sellerId))).toEqual(read);
    expect(await value(other, () => rates.findForUpdate(other, sellerId))).toBeNull();
    expect(await value(other, () => rates.remove(other, sellerId))).toBe(false);

    expect(await value(market, () => rates.remove(market, sellerId))).toBe(true);
    expect(await value(market, () => rates.find(market, sellerId))).toBeNull();
    expect(
      await code_(
        sql.query(
          `INSERT INTO commission_payouts.seller_commission_rates (market_id, seller_id, tenant_id, rate_bps, updated_at, updated_by)
           VALUES ($1, $2, $3, 3001, now(), $4)`,
          [market.marketId, ids.next(), market.tenantId, ids.next()],
        ),
      ),
    ).toBe(CHECK);
  });

  it('appends a fact once, pages newest first and sums by kind, per seller and Market', async () => {
    const sellerId = ids.next<'Seller'>();
    const first = factOf(sellerId);
    const second = factOf(sellerId, T0.add({ minutes: 1 }));

    expect(await value(market, () => ledger.append(market, first))).toBe(5);
    // A replay of the same facts with new ids writes nothing: the key is (seller order, kind, line).
    const replay = first.map((row) => ({ ...row, id: ids.next<'LedgerEntry'>() }));
    expect(await value(market, () => ledger.append(market, replay))).toBe(0);
    expect(await value(market, () => ledger.append(market, second))).toBe(5);
    expect(await value(market, () => ledger.hasSellerOrder(market, first[0]!.sellerOrderId))).toBe(
      true,
    );

    const page = await value(market, () =>
      ledger.list(market, sellerId, { limit: 6, after: null }),
    );
    expect(page).toHaveLength(6);
    expect(page.slice(0, 5).every((row) => row.sellerOrderId === second[0]!.sellerOrderId)).toBe(
      true,
    );
    const last = page[5]!;
    const rest = await value(market, () =>
      ledger.list(market, sellerId, {
        limit: 10,
        after: { recordedAt: last.recordedAt, id: last.id },
      }),
    );
    expect(rest).toHaveLength(4);
    expect(new Set([...page, ...rest].map((row) => row.id)).size).toBe(10);
    expect(
      page.find(
        (row) => row.kind === 'commission' && row.rateBps === 1500 && row.amount.amount === 46n,
      ),
    ).toMatchObject({
      rateBps: 1500,
      amount: money(46n, currency),
      baseAmount: 305n,
    });

    const sums = await value(market, () => ledger.sums(market, sellerId));
    expect(Object.fromEntries(sums.map((s) => [s.kind, s.amount]))).toEqual({
      sale: 2870n,
      commission: 392n,
      shipping: 1000n,
    });
    expect(
      await value(other, () => ledger.list(other, sellerId, { limit: 10, after: null })),
    ).toEqual([]);
    expect(await value(other, () => ledger.sums(other, sellerId))).toEqual([]);
  });

  it('refuses any change or delete of a ledger row, by the application and by the owner', async () => {
    const rows = factOf(ids.next<'Seller'>());
    await value(market, () => ledger.append(market, rows));
    const target = rows[0]!.id;

    expect(
      await code_(
        sql.query(`UPDATE commission_payouts.ledger_entries SET amount = 1 WHERE id = $1`, [
          target,
        ]),
      ),
    ).toBe(NO_PRIVILEGE);
    expect(
      await code_(
        sql.query(`DELETE FROM commission_payouts.ledger_entries WHERE id = $1`, [target]),
      ),
    ).toBe(NO_PRIVILEGE);
    expect(
      await code_(
        owner.query(`UPDATE commission_payouts.ledger_entries SET amount = 1 WHERE id = $1`, [
          target,
        ]),
      ),
    ).toBe(RESTRICT);
    expect(
      await code_(
        owner.query(`DELETE FROM commission_payouts.ledger_entries WHERE id = $1`, [target]),
      ),
    ).toBe(RESTRICT);
    expect(await code_(owner.query(`TRUNCATE commission_payouts.ledger_entries`))).toBe(RESTRICT);
  });

  it('refuses rows that do not fit their kind', async () => {
    const insert = (
      kind: string,
      line: boolean,
      amount: number,
      rate: number | null,
      base: number | null,
    ) =>
      code_(
        sql.query(
          `INSERT INTO commission_payouts.ledger_entries (id, market_id, tenant_id, seller_id, order_id, seller_order_id, order_line_id, kind, amount, currency, rate_bps, base_amount, occurred_at, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now(), now())`,
          [
            ids.next(),
            market.marketId,
            market.tenantId,
            ids.next(),
            ids.next(),
            ids.next(),
            line ? ids.next() : null,
            kind,
            amount,
            currency,
            rate,
            base,
          ],
        ),
      );

    expect(await insert('sale', true, 0, null, null)).toBe(CHECK);
    expect(await insert('sale', true, -5, null, null)).toBe(CHECK);
    expect(await insert('shipping', true, 500, null, null)).toBe(CHECK);
    expect(await insert('sale', false, 500, null, null)).toBe(CHECK);
    expect(await insert('sale', true, 500, 1500, 400)).toBe(CHECK);
    expect(await insert('commission', true, 50, null, null)).toBe(CHECK);
    expect(await insert('commission', true, 50, 3001, 1000)).toBe(CHECK);
    expect(await insert('commission', true, 500, 1500, 400)).toBe(CHECK);
    expect(await insert('refund', true, 50, null, null)).toBe(CHECK);
    expect(await insert('commission', true, 0, 0, 1000)).toBe('allowed');
    expect(await insert('sale', true, 1, null, null)).toBe('allowed');
  });
  it("keeps a lowered line's saving, sums it by window net of refunds, and checks it (customers 4b)", async () => {
    const sellerId = ids.next<'Seller'>();
    const paid = factOf(sellerId);
    // Line 1 was lowered for the buyer's exclusive seller: 75 taken at 7.5 %, 150 at 15 %.
    const lowered: LedgerEntry = {
      ...paid[1]!,
      amount: money(75n, currency),
      rateBps: 750,
      standardRateBps: 1500,
      savedAmount: 75n,
    };
    await value(market, () => ledger.append(market, [paid[0]!, lowered, ...paid.slice(2)]));
    const stored = await value(market, () =>
      ledger.listSellerOrder(market, paid[0]!.sellerOrderId),
    );
    expect(stored.find((r) => r.id === lowered.id)).toMatchObject({
      standardRateBps: 1500,
      savedAmount: 75n,
    });
    expect(stored.find((r) => r.id === paid[3]!.id)).not.toHaveProperty('savedAmount');
    const refundId = ids.next<'Refund'>();
    await value(market, () =>
      ledger.append(market, [
        {
          ...reversal(paid[0]!, 'refund-commission', refundId, 25n, paid[0]!.orderLineId, {
            rateBps: 750,
            baseAmount: 333n,
          }),
          standardRateBps: 1500,
          savedAmount: 25n,
          occurredAt: T0.add({ hours: 30 }),
        },
      ]),
    );
    const windows = [
      { from: T0.subtract({ hours: 1 }), to: T0.add({ hours: 1 }) },
      { from: T0.add({ hours: 1 }), to: T0.add({ hours: 48 }) },
      { from: T0.subtract({ hours: 1 }), to: T0.add({ hours: 48 }) },
    ];
    // The refund's window gives back what an earlier window saved: it nets negative.
    expect(await value(market, () => ledger.savingsBetween(market, sellerId, windows))).toEqual([
      [{ currency, saved: 75n }],
      [{ currency, saved: -25n }],
      [{ currency, saved: 50n }],
    ]);
    expect(await value(other, () => ledger.savingsBetween(other, sellerId, windows))).toEqual([
      [],
      [],
      [],
    ]);

    const insert = (
      kind: string,
      rate: number | null,
      standard: number | null,
      saved: number | null,
    ) =>
      code_(
        sql.query(
          `INSERT INTO commission_payouts.ledger_entries (id, market_id, tenant_id, seller_id, order_id, seller_order_id, order_line_id, kind, amount, currency, rate_bps, base_amount, standard_rate_bps, saved_amount, occurred_at, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 10, $9, $10, $11, $12, $13, now(), now())`,
          [
            ids.next(),
            market.marketId,
            market.tenantId,
            ids.next(),
            ids.next(),
            ids.next(),
            ids.next(),
            kind,
            currency,
            rate,
            rate === null ? null : 1000,
            standard,
            saved,
          ],
        ),
      );
    expect(await insert('commission', 750, 1500, null)).toBe(CHECK);
    expect(await insert('commission', 750, null, 10)).toBe(CHECK);
    expect(await insert('commission', 750, 700, 10)).toBe(CHECK);
    expect(await insert('commission', 750, 1500, -1)).toBe(CHECK);
    expect(await insert('sale', null, 1500, 10)).toBe(CHECK);
    // The commission at the standard rate never exceeds the base (amount 10 + saving > 1000).
    expect(await insert('commission', 750, 1500, 991)).toBe(CHECK);
    expect(await insert('commission', 750, 3001, 10)).toBe(CHECK);
    expect(await insert('commission', 750, 1500, 75)).toBe('allowed');
  });

  it('gives each partial refund of a line its own rows, and a replay of a refund none', async () => {
    const sellerId = ids.next<'Seller'>();
    const paid = factOf(sellerId);
    await value(market, () => ledger.append(market, paid));
    const line = paid[0]!.orderLineId!;
    const refund1 = ids.next<'Refund'>();
    const refund2 = ids.next<'Refund'>();
    const rows = (refundId: Id<'Refund'>) => [
      reversal(paid[0]!, 'refund-sale', refundId, 367n, line),
      reversal(paid[0]!, 'refund-commission', refundId, 50n, line, {
        rateBps: 1500,
        baseAmount: 333n,
      }),
      reversal(paid[0]!, 'refund-shipping', refundId, 250n, null),
    ];

    expect(await value(market, () => ledger.append(market, rows(refund1)))).toBe(3);
    // The same refund again, with new row ids: ON CONFLICT DO NOTHING.
    expect(await value(market, () => ledger.append(market, rows(refund1)))).toBe(0);
    // Another refund of the same line and shipping writes its own rows.
    expect(await value(market, () => ledger.append(market, rows(refund2)))).toBe(3);

    const stored = await value(market, () =>
      ledger.listSellerOrder(market, paid[0]!.sellerOrderId),
    );
    expect(stored).toHaveLength(11);
    expect(stored.filter((r) => r.sourceId === refund1)).toHaveLength(3);
    expect(stored.filter((r) => r.sourceId === null).map((r) => r.kind)).toEqual(
      expect.arrayContaining(['sale', 'commission', 'shipping']),
    );
    expect(
      stored.find((r) => r.kind === 'refund-commission' && r.sourceId === refund2),
    ).toMatchObject({ rateBps: 1500, baseAmount: 333n, amount: money(50n, currency) });
    const sums = await value(market, () => ledger.sums(market, sellerId));
    expect(Object.fromEntries(sums.map((s) => [s.kind, s.amount]))).toMatchObject({
      sale: 1435n,
      'refund-sale': 734n,
      'refund-commission': 100n,
      'refund-shipping': 500n,
    });
    expect(await value(other, () => ledger.listSellerOrder(other, paid[0]!.sellerOrderId))).toEqual(
      [],
    );
  });

  it('checks the kind, the source, the line and the amount of the new kinds', async () => {
    const insert = (
      kind: string,
      o: {
        line?: boolean;
        source?: boolean;
        amount: number;
        rate?: number | null;
        base?: number | null;
      },
    ) =>
      code_(
        sql.query(
          `INSERT INTO commission_payouts.ledger_entries (id, market_id, tenant_id, seller_id, order_id, seller_order_id, order_line_id, kind, amount, currency, rate_bps, base_amount, source_id, occurred_at, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now(), now())`,
          [
            ids.next(),
            market.marketId,
            market.tenantId,
            ids.next(),
            ids.next(),
            ids.next(),
            o.line ? ids.next() : null,
            kind,
            o.amount,
            currency,
            o.rate ?? null,
            o.base ?? null,
            o.source === false ? null : ids.next(),
          ],
        ),
      );

    // Every reversal and dispute kind names its source; the original kinds name none.
    expect(await insert('refund-sale', { line: true, amount: 5 })).toBe('allowed');
    expect(await insert('refund-sale', { line: true, source: false, amount: 5 })).toBe(CHECK);
    expect(await insert('sale', { line: true, amount: 5 })).toBe(CHECK);
    expect(await insert('shipping', { amount: 5 })).toBe(CHECK);
    expect(await insert('commission', { line: true, amount: 5, rate: 1500, base: 50 })).toBe(CHECK);
    // The line: sale, commission and their reversals have one; shipping, its reversal and the
    // dispute kinds do not.
    expect(await insert('refund-sale', { amount: 5 })).toBe(CHECK);
    expect(await insert('refund-shipping', { line: true, amount: 5 })).toBe(CHECK);
    expect(await insert('refund-shipping', { amount: 5 })).toBe('allowed');
    expect(await insert('dispute-debit', { amount: 5 })).toBe('allowed');
    expect(await insert('dispute-reinstate', { amount: 5 })).toBe('allowed');
    expect(await insert('dispute-debit', { line: true, amount: 5 })).toBe(CHECK);
    expect(await insert('dispute-reinstate', { source: false, amount: 5 })).toBe(CHECK);
    // Amounts: a reversal of a sale, a fee or a dispute is never zero; a commission reversal may be.
    expect(await insert('refund-sale', { line: true, amount: 0 })).toBe(CHECK);
    expect(await insert('refund-shipping', { amount: 0 })).toBe(CHECK);
    expect(await insert('dispute-debit', { amount: 0 })).toBe(CHECK);
    expect(await insert('refund-commission', { line: true, amount: 0, rate: 1500, base: 0 })).toBe(
      'allowed',
    );
    // A commission reversal carries the rate and a base it never exceeds; nothing else does.
    expect(await insert('refund-commission', { line: true, amount: 5 })).toBe(CHECK);
    expect(
      await insert('refund-commission', { line: true, amount: 50, rate: 1500, base: 40 }),
    ).toBe(CHECK);
    expect(await insert('refund-commission', { line: true, amount: 5, rate: 3001, base: 40 })).toBe(
      CHECK,
    );
    expect(await insert('refund-sale', { line: true, amount: 5, rate: 1500, base: 40 })).toBe(
      CHECK,
    );
    expect(await insert('refund-shipping', { amount: 5, rate: 1500, base: 40 })).toBe(CHECK);
    expect(await insert('refund-something', { line: true, amount: 5 })).toBe(CHECK);
    // A seller's cashback (customers phase 4c): per seller order, names its credit, never zero.
    expect(await insert('cashback-seller', { amount: 5 })).toBe('allowed');
    expect(await insert('cashback-seller', { source: false, amount: 5 })).toBe(CHECK);
    expect(await insert('cashback-seller', { line: true, amount: 5 })).toBe(CHECK);
    expect(await insert('cashback-seller', { amount: 0 })).toBe(CHECK);
    expect(await insert('cashback-seller', { amount: 5, rate: 1500, base: 40 })).toBe(CHECK);
    // Its return after a refund's clawback (customers phase 4c-2): the same shape.
    expect(await insert('refund-cashback-seller', { amount: 5 })).toBe('allowed');
    expect(await insert('refund-cashback-seller', { source: false, amount: 5 })).toBe(CHECK);
    expect(await insert('refund-cashback-seller', { line: true, amount: 5 })).toBe(CHECK);
    expect(await insert('refund-cashback-seller', { amount: 0 })).toBe(CHECK);
    expect(await insert('refund-cashback-seller', { amount: 5, rate: 1500, base: 40 })).toBe(CHECK);
  });

  it('checks the tax on the commission: its own rate limit, its source, line, base and zero', async () => {
    const insert = (
      kind: string,
      o: Partial<Record<'line' | 'source' | 'rate' | 'base' | 'amount', unknown>>,
    ) =>
      code_(
        sql.query(
          `INSERT INTO commission_payouts.ledger_entries (id, market_id, tenant_id, seller_id, order_id, seller_order_id, order_line_id, kind, amount, currency, rate_bps, base_amount, source_id, occurred_at, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now(), now())`,
          [
            ids.next(),
            market.marketId,
            market.tenantId,
            ids.next(),
            ids.next(),
            ids.next(),
            o.line === undefined ? ids.next() : o.line,
            kind,
            o.amount ?? 15,
            currency,
            o.rate === undefined ? 1000 : o.rate,
            o.base === undefined ? 150 : o.base,
            o.source ?? null,
          ],
        ),
      );
    for (const [kind, right, wrong] of [
      ['commission-tax', null, ids.next()],
      ['refund-commission-tax', ids.next(), null],
    ] as const) {
      expect(await insert(kind, { source: right })).toBe('allowed');
      expect(await insert(kind, { source: wrong })).toBe(CHECK);
      expect(await insert(kind, { source: right, line: null })).toBe(CHECK);
      // The tax rate is not held to the commission's 30 %, but to tax's own 50 %.
      expect(await insert(kind, { source: right, rate: 5000, amount: 75 })).toBe('allowed');
      expect(await insert(kind, { source: right, rate: 5001 })).toBe(CHECK);
      expect(await insert(kind, { source: right, rate: -1 })).toBe(CHECK);
      expect(await insert(kind, { source: right, rate: null })).toBe(CHECK);
      expect(await insert(kind, { source: right, base: null })).toBe(CHECK);
      expect(await insert(kind, { source: right, amount: 151 })).toBe(CHECK);
      expect(await insert(kind, { source: right, amount: -1 })).toBe(CHECK);
      expect(await insert(kind, { source: right, amount: 0 })).toBe('allowed');
    }
    // Neither a saving nor a reward is ever on a tax row.
    for (const [columns, constraint] of [
      ['standard_rate_bps, saved_amount', 'ledger_entries_exclusive_saving_check'],
      ['reward_amount', 'ledger_entries_reward_check'],
    ] as const) {
      const extra = columns.split(', ').map(() => '1000');
      await expect(
        sql.query(
          `INSERT INTO commission_payouts.ledger_entries (id, market_id, tenant_id, seller_id, order_id, seller_order_id, order_line_id, kind, amount, currency, rate_bps, base_amount, occurred_at, recorded_at, ${columns})
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'commission-tax', 1, $8, 1000, 100000, now(), now(), ${extra.join(', ')})`,
          [
            ids.next(),
            market.marketId,
            market.tenantId,
            ids.next(),
            ids.next(),
            ids.next(),
            ids.next(),
            currency,
          ],
        ),
      ).rejects.toMatchObject({ code: CHECK, constraint });
    }
    // The commission's own limit did not move.
    expect(await insert('commission', { rate: 3001 })).toBe(CHECK);
    expect(await insert('commission', { rate: 3000 })).toBe('allowed');
    const unvalidated = await sql.query(
      `SELECT conname FROM pg_constraint
        WHERE NOT convalidated AND conrelid IN ('commission_payouts.ledger_entries'::regclass,
          'reporting.ledger_entries'::regclass, 'reporting.daily_ledger'::regclass)`,
    );
    expect(unvalidated.rows).toEqual([]);
  });

  it('reads the tax on the commission in the sums and lists, one row per fact', async () => {
    const sellerId = ids.next<'Seller'>();
    const paid = factOf(sellerId);
    await value(market, () => ledger.append(market, paid));
    const before = totalsOf(
      Object.fromEntries(
        (await value(market, () => ledger.sums(market, sellerId))).map((s) => [s.kind, s.amount]),
      ),
    );
    expect(before).toMatchObject({ commissionTax: 0n, refundedCommissionTax: 0n });
    const tax = reversal(paid[1]!, 'commission-tax', null, 15n, paid[1]!.orderLineId, {
      rateBps: 1000,
      baseAmount: 150n,
    });
    const back = reversal(
      paid[1]!,
      'refund-commission-tax',
      ids.next<'Refund'>(),
      5n,
      paid[1]!.orderLineId,
      { rateBps: 1000, baseAmount: 50n },
    );
    const append = (rows: readonly LedgerEntry[]) =>
      value(market, () => ledger.append(market, rows));
    expect(await append([tax, back])).toBe(2);
    // The same posting again writes nothing, and the database itself refuses a second row.
    expect(
      await append([tax, back].map((row) => ({ ...row, id: ids.next<'LedgerEntry'>() }))),
    ).toBe(0);
    expect(
      await code_(
        insertCommissionTaxRows(sql, market, [{ ...tax, id: ids.next<'LedgerEntry'>() }]),
      ),
    ).toBe('23505');
    const sums = await value(market, () => ledger.sums(market, sellerId));
    expect(totalsOf(Object.fromEntries(sums.map((s) => [s.kind, s.amount])))).toEqual({
      ...before,
      commissionTax: 15n,
      refundedCommissionTax: 5n,
      balance: before.balance - 10n,
    });
    const listed = await value(market, () =>
      ledger.list(market, sellerId, { limit: 10, after: null }),
    );
    expect(listed.find((row) => row.kind === 'commission-tax')).toEqual(tax);
    expect(listed.find((row) => row.kind === 'refund-commission-tax')).toEqual(back);
  });

  it('takes a charge for extra points and its tax once, and only in their shape (ADR-0081)', async () => {
    const sellerId = ids.next<'Seller'>();
    const paid = factOf(sellerId);
    const row = (
      kind: LedgerEntry['kind'],
      amount: bigint,
      sourceId: LedgerEntry['sourceId'],
      over: Partial<LedgerEntry> = {},
    ): LedgerEntry => ({
      ...paid[0]!,
      id: ids.next<'LedgerEntry'>(),
      kind,
      orderLineId: null,
      amount: money(amount, currency),
      rateBps: null,
      baseAmount: null,
      sourceId,
      ...over,
    });
    const append = (...rows: LedgerEntry[]) => value(market, () => ledger.append(market, rows));
    await append(...paid);
    const sumsOf = async () =>
      totalsOf(
        Object.fromEntries(
          (await value(market, () => ledger.sums(market, sellerId))).map((s) => [s.kind, s.amount]),
        ),
      );
    const before = await sumsOf();
    const [charge, back] = [ids.next<'LoyaltyShopCharge'>(), ids.next<'LoyaltyShopCharge'>()];
    const taxed = (base: bigint) => ({ rateBps: 1000, baseAmount: base });
    const charged = () => [
      row('seller-points', 80n, charge),
      row('seller-points-tax', 8n, charge, taxed(80n)),
    ];
    expect(await append(...charged())).toBe(2);
    expect(await append(...charged())).toBe(0);
    await append(
      row('refund-seller-points', 40n, back),
      row('refund-seller-points-tax', 4n, back, taxed(40n)),
    );
    expect(await sumsOf()).toEqual({
      ...before,
      sellerPoints: 40n,
      sellerPointsTax: 4n,
      balance: before.balance - 44n,
    });
    const source = () => ids.next<'LoyaltyShopCharge'>();
    for (const wrong of [
      row('seller-points', 80n, null),
      row('seller-points', 0n, source()),
      row('seller-points', 80n, source(), taxed(80n)),
      row('seller-points', 80n, source(), { orderLineId: paid[0]!.orderLineId }),
      row('seller-points-tax', 8n, source()),
      row('seller-points-tax', 8n, source(), { rateBps: 5001, baseAmount: 80n }),
      row('refund-seller-points-tax', 81n, source(), taxed(80n)),
    ]) {
      await expect(append(wrong)).rejects.toThrow(/ledger_entries_\w+_check/);
    }
  });

  it("appends a seller's cashback once per credit and sums it as a debit", async () => {
    const sellerId = ids.next<'Seller'>();
    const paid = factOf(sellerId);
    const creditId = ids.next<'PromotionCredit'>();
    const cashback: LedgerEntry = {
      ...paid[0]!,
      id: ids.next<'LedgerEntry'>(),
      kind: 'cashback-seller',
      orderLineId: null,
      amount: money(70n, currency),
      sourceId: creditId,
    };
    await value(market, () => ledger.append(market, paid));
    expect(await value(market, () => ledger.append(market, [cashback]))).toBe(1);
    // The same credit again, under a new row id, writes nothing.
    expect(
      await value(market, () =>
        ledger.append(market, [{ ...cashback, id: ids.next<'LedgerEntry'>() }]),
      ),
    ).toBe(0);
    const sums = await value(market, () => ledger.sums(market, sellerId));
    expect(Object.fromEntries(sums.map((s) => [s.kind, s.amount]))).toMatchObject({
      'cashback-seller': 70n,
    });
    const listed = await value(market, () =>
      ledger.list(market, sellerId, { limit: 10, after: null }),
    );
    expect(listed.find((row) => row.kind === 'cashback-seller')).toMatchObject({
      sourceId: creditId,
      amount: money(70n, currency),
    });
  });

  it("appends a seller's cashback return once per clawback and nets it against the cashback", async () => {
    const sellerId = ids.next<'Seller'>();
    const paid = factOf(sellerId);
    const cashback: LedgerEntry = {
      ...paid[0]!,
      id: ids.next<'LedgerEntry'>(),
      kind: 'cashback-seller',
      orderLineId: null,
      amount: money(70n, currency),
      sourceId: ids.next<'PromotionCredit'>(),
    };
    const clawbackId = ids.next<'CreditClawback'>();
    const returned: LedgerEntry = {
      ...cashback,
      id: ids.next<'LedgerEntry'>(),
      kind: 'refund-cashback-seller',
      amount: money(30n, currency),
      sourceId: clawbackId,
    };
    await value(market, () => ledger.append(market, [...paid, cashback]));
    expect(await value(market, () => ledger.append(market, [returned]))).toBe(1);
    // The same clawback again, under a new row id, writes nothing.
    expect(
      await value(market, () =>
        ledger.append(market, [{ ...returned, id: ids.next<'LedgerEntry'>() }]),
      ),
    ).toBe(0);
    const sums = await value(market, () => ledger.sums(market, sellerId));
    expect(Object.fromEntries(sums.map((s) => [s.kind, s.amount]))).toMatchObject({
      'cashback-seller': 70n,
      'refund-cashback-seller': 30n,
    });
    const totals = totalsOf(Object.fromEntries(sums.map((s) => [s.kind, s.amount])));
    expect(totals.sellerCashback).toBe(40n);
  });

  it('keeps the new rows insert-only too', async () => {
    const paid = factOf(ids.next<'Seller'>());
    const row = reversal(paid[0]!, 'refund-sale', ids.next<'Refund'>(), 5n, paid[0]!.orderLineId);
    await value(market, () => ledger.append(market, [...paid, row]));
    expect(
      await code_(
        sql.query(`UPDATE commission_payouts.ledger_entries SET amount = 1 WHERE id = $1`, [
          row.id,
        ]),
      ),
    ).toBe(NO_PRIVILEGE);
    expect(
      await code_(
        owner.query(`DELETE FROM commission_payouts.ledger_entries WHERE id = $1`, [row.id]),
      ),
    ).toBe(RESTRICT);
  });
});
