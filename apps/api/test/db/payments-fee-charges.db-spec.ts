import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { DisputeRecord } from '../../src/modules/payments/application/ports/dispute-store';
import { mergeDisputeState } from '../../src/modules/payments/domain/dispute';
import type { FeeCharge } from '../../src/modules/payments/domain/fee-charge';
import { PrismaDisputeStore } from '../../src/modules/payments/infrastructure/prisma-dispute-store';
import { PrismaFeeStore } from '../../src/modules/payments/infrastructure/prisma-fee-store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Stripe's fees on PostgreSQL (net revenue PR 1.3), as the application role, for both Market
// fixtures: one row per balance transaction that never changes, a queue that is claimed once, the
// pass over past payments, the Market guard, and the CHECKs and grants behind them.

const T0 = Temporal.Instant.from('2026-12-25T01:00:00Z');
const CHECK = '23514';
const FOREIGN_KEY = '23503';
const NO_PRIVILEGE = '42501';
let sequence = 0;
const ref = (prefix: string) => `${prefix}_test_${process.pid}_${(sequence += 1)}_${Date.now()}`;

describe.each(TEST_MARKETS)('fee store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let store: PrismaFeeStore;
  let disputes: PrismaDisputeStore;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaFeeStore(db.service);
    disputes = new PrismaDisputeStore(db.service);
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

  const value = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const charge = (fields: Partial<FeeCharge> = {}): FeeCharge => ({
    id: randomUUID(),
    kind: 'payment-processing',
    orderId: randomUUID(),
    disputeId: null,
    amountMinor: 59n,
    taxMinor: 5n,
    currency: code === 'AU' ? 'AUD' : 'JPY',
    providerBalanceTxnRef: ref('txn'),
    chargedAt: T0,
    recordedAt: T0,
    ...fields,
  });
  const dispute = (fields: Partial<DisputeRecord> = {}): DisputeRecord => ({
    id: randomUUID(),
    providerDisputeId: ref('dp'),
    orderId: randomUUID(),
    paymentIntentRef: 'pi_test_0001',
    amountMinor: 3000n,
    currency: 'AUD',
    ...mergeDisputeState(
      null,
      {
        status: 'needs_response',
        reason: 'fraudulent',
        evidenceDueBy: null,
        fundsWithdrawn: true,
        fundsReinstated: false,
      },
      T0,
    ),
    openedAt: T0,
    createdAt: T0,
    updatedAt: T0,
    lastReadAt: T0,
    version: 1,
    ...fields,
  });

  it('stores a fee once per balance transaction, for its own Market only', async () => {
    const fee = charge();
    expect(await value(market, () => store.insertCharge(market, fee))).toBe('inserted');
    expect(
      await value(market, () => store.insertCharge(market, { ...fee, id: randomUUID() })),
    ).toBe('duplicate');

    expect(await value(market, () => store.chargesOfOrders(market, [fee.orderId]))).toEqual([fee]);
    expect(await value(other, () => store.chargesOfOrders(other, [fee.orderId]))).toEqual([]);
    expect(await value(market, () => store.chargesOfOrders(market, []))).toEqual([]);
  });

  it('never lets the application change or delete a fee', async () => {
    const fee = charge();
    await value(market, () => store.insertCharge(market, fee));
    await expect(
      sql.query('UPDATE payments.fee_charges SET amount_minor = 1 WHERE id = $1', [fee.id]),
    ).rejects.toMatchObject({ code: NO_PRIVILEGE });
    await expect(
      sql.query('DELETE FROM payments.fee_charges WHERE id = $1', [fee.id]),
    ).rejects.toMatchObject({ code: NO_PRIVILEGE });
  });

  it('ties a dispute fee to a dispute of the same Market', async () => {
    const row = dispute();
    await value(market, () => disputes.insert(market, row));
    const fee = charge({ kind: 'dispute', disputeId: row.id, orderId: row.orderId });

    await expect(value(other, () => store.insertCharge(other, fee))).rejects.toThrow();
    expect(await value(market, () => store.insertCharge(market, fee))).toBe('inserted');
  });

  const insertCharge = (change: Record<string, unknown>) => {
    const values: Record<string, unknown> = {
      market_id: code,
      id: randomUUID(),
      tenant_id: market.tenantId,
      kind: 'payment-processing',
      order_id: randomUUID(),
      dispute_id: null,
      amount_minor: 59,
      tax_minor: 5,
      currency: 'AUD',
      provider_balance_txn_ref: ref('txn'),
      provider_created_at: T0.toString(),
      recorded_at: T0.toString(),
      ...change,
    };
    const columns = Object.keys(values);
    return sql.query(
      `INSERT INTO payments.fee_charges (${columns.join(', ')})
       VALUES (${columns.map((_c, i) => `$${i + 1}`).join(', ')})`,
      Object.values(values),
    );
  };
  it.each<[string, Record<string, unknown>, string]>([
    ['a fee of zero', { amount_minor: 0, tax_minor: null }, CHECK],
    ['a fee given back', { amount_minor: -59 }, CHECK],
    ['a tax above its fee', { tax_minor: 60 }, CHECK],
    ['an unknown kind', { kind: 'connect-account' }, CHECK],
    ['a dispute fee without its dispute', { kind: 'dispute' }, CHECK],
    ['a payment fee with a dispute', { dispute_id: randomUUID() }, CHECK],
    ['an unknown dispute', { kind: 'dispute', dispute_id: randomUUID() }, FOREIGN_KEY],
    ['a lower-case currency', { currency: 'aud' }, CHECK],
    ['a malformed transaction id', { provider_balance_txn_ref: 'ch_1' }, CHECK],
  ])('refuses %s', async (_name, change, sqlState) => {
    await expect(insertCharge(change)).rejects.toMatchObject({ code: sqlState });
  });

  it('queues a subject once, claims each attempt once and ends in one state', async () => {
    const orderId = randomUUID();
    const subject = { kind: 'payment-processing', subjectId: orderId } as const;
    const read = { ...subject, orderId, providerRef: 'pi_test_0001' };
    // Before every other row of this file, so the batch below starts with it.
    const at = Temporal.Instant.from('2020-01-01T00:00:00Z');
    expect(await value(market, () => store.enqueue(market, [read], at))).toBe(1);
    expect(await value(market, () => store.enqueue(market, [read], T0))).toBe(0);
    expect(await value(market, () => store.due(market, at, 1))).toEqual([
      { ...read, state: 'pending', attempts: 0 },
    ]);
    expect(await value(market, () => store.due(market, at.subtract({ seconds: 1 }), 5))).toEqual(
      [],
    );
    expect(await value(other, () => store.readsOfOrders(other, [orderId]))).toEqual([]);

    const next = at.add({ minutes: 1 });
    expect(await value(other, () => store.claim(other, subject, 0, next))).toBe(false);
    expect(await value(market, () => store.claim(market, subject, 0, next))).toBe(true);
    expect(await value(market, () => store.claim(market, subject, 0, next))).toBe(false);
    expect(await value(market, () => store.due(market, at, 5))).toEqual([]);

    expect(await value(market, () => store.markRead(market, subject, T0))).toBe(true);
    expect(await value(market, () => store.markRead(market, subject, T0))).toBe(false);
    expect(await value(market, () => store.markFailed(market, subject))).toBe(false);
    expect(await value(market, () => store.readsOfOrders(market, [orderId]))).toEqual([
      { ...read, state: 'read', attempts: 1 },
    ]);
    expect(await value(other, () => store.reopen(other, subject, T0))).toBe(false);
    expect(await value(market, () => store.reopen(market, subject, T0))).toBe(true);
    expect(await value(market, () => store.reopen(market, subject, T0))).toBe(false);
    expect(await value(market, () => store.readsOfOrders(market, [orderId]))).toEqual([
      { ...read, state: 'pending', attempts: 0 },
    ]);
  });

  it('stores a payment without a PaymentIntent as failed, and gives a pending one up', async () => {
    const [first, second] = [randomUUID(), randomUUID()];
    const kind = 'payment-processing' as const;
    await value(market, () =>
      store.enqueue(
        market,
        [
          { kind, subjectId: first, orderId: first, providerRef: null },
          { kind, subjectId: second, orderId: second, providerRef: 'pi_test_0002' },
        ],
        T0,
      ),
    );
    expect(await value(market, () => store.markFailed(market, { kind, subjectId: second }))).toBe(
      true,
    );
    expect(
      (await value(market, () => store.readsOfOrders(market, [first, second]))).map((r) => r.state),
    ).toEqual(['failed', 'failed']);
  });

  it('lets a payment without a card be read, but never wait for Stripe', async () => {
    const orderId = randomUUID();
    const subject = { kind: 'payment-processing' as const, subjectId: orderId };
    await value(market, () =>
      store.enqueue(market, [{ ...subject, orderId, providerRef: null }], T0),
    );
    expect(await value(market, () => store.markRead(market, subject, T0))).toBe(true);
    expect((await value(market, () => store.readsOfOrders(market, [orderId])))[0]).toMatchObject({
      state: 'read',
      providerRef: null,
    });
  });

  it('refuses a queue row that contradicts itself, and changing what it reads', async () => {
    const orderId = randomUUID();
    const insert = (kind: string, subject: string, provider: string | null, state: string) =>
      sql.query(
        `INSERT INTO payments.fee_reads (market_id, kind, subject_id, tenant_id, order_id,
           provider_ref, state, attempts, next_attempt_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 0, now(), now())`,
        [code, kind, subject, market.tenantId, orderId, provider, state],
      );
    const refused: [string, string, string | null, string][] = [
      ['payment-processing', orderId, null, 'pending'],
      ['payment-processing', orderId, 'dp_test_1', 'pending'],
      ['payment-processing', randomUUID(), 'pi_test_1', 'pending'],
      ['dispute', randomUUID(), 'pi_test_1', 'pending'],
      ['dispute', randomUUID(), null, 'failed'],
      ['payment-processing', orderId, 'pi_test_1', 'read'],
    ];
    for (const row of refused) {
      await expect(insert(...row)).rejects.toMatchObject({ code: CHECK });
    }
    await insert('payment-processing', orderId, 'pi_test_1', 'pending');
    await expect(
      sql.query(`UPDATE payments.fee_reads SET provider_ref = 'pi_test_2' WHERE order_id = $1`, [
        orderId,
      ]),
    ).rejects.toMatchObject({ code: NO_PRIVILEGE });
  });

  it('moves the pass over past payments one page at a time and starts the next after it', async () => {
    await owner.query('DELETE FROM payments.fee_backfill WHERE market_id = $1', [code]);
    const window = { from: null, to: T0 };
    expect(await value(market, () => store.findBackfill(market))).toBeNull();
    expect(await value(market, () => store.startBackfill(market, null, window, T0))).toBe(true);
    expect(await value(market, () => store.startBackfill(market, null, window, T0))).toBe(false);
    const open = (await value(market, () => store.findBackfill(market)))!;
    expect(open).toEqual({ windowFrom: null, windowTo: T0, after: null, finishedAt: null });

    const page = randomUUID();
    const t1 = T0.add({ minutes: 5 });
    expect(await value(market, () => store.advanceBackfill(market, open, page, t1))).toBe(true);
    expect(await value(market, () => store.advanceBackfill(market, open, page, t1))).toBe(false);
    const next = { from: T0.subtract({ hours: 24 }), to: T0.add({ hours: 24 }) };
    // Not before the open pass has ended.
    expect(await value(market, () => store.startBackfill(market, T0, next, t1))).toBe(false);
    expect(
      await value(market, () => store.advanceBackfill(market, { ...open, after: page }, null, t1)),
    ).toBe(true);
    expect(await value(market, () => store.startBackfill(market, T0, next, t1))).toBe(true);
    expect(await value(market, () => store.findBackfill(market))).toEqual({
      windowFrom: next.from,
      windowTo: next.to,
      after: null,
      finishedAt: null,
    });
  });

  it('finds disputes by order, and pages those that withdrew money by id', async () => {
    const withdrawn = [dispute(), dispute(), dispute()].sort((a, b) => (a.id < b.id ? -1 : 1));
    const inquiry = dispute({
      orderId: withdrawn[0]!.orderId,
      openedAt: T0.add({ minutes: 1 }),
      ...mergeDisputeState(
        null,
        {
          status: 'warning_closed',
          reason: 'general',
          evidenceDueBy: null,
          fundsWithdrawn: false,
          fundsReinstated: false,
        },
        T0,
      ),
    });
    for (const row of [...withdrawn, inquiry]) {
      await value(market, () => disputes.insert(market, row));
    }

    expect(
      await value(market, () => disputes.findByOrders(market, [withdrawn[0]!.orderId])),
    ).toEqual([withdrawn[0], inquiry]);
    expect(await value(other, () => disputes.findByOrders(other, [withdrawn[0]!.orderId]))).toEqual(
      [],
    );

    const seen: string[] = [];
    let after: string | null = null;
    for (;;) {
      const cursor: string | null = after;
      const page: DisputeRecord[] = await value(market, () =>
        disputes.withdrawnAfter(market, cursor, 2),
      );
      if (page.length === 0) break;
      seen.push(...page.map((row) => row.id));
      after = page.at(-1)!.id;
    }
    expect(seen).toEqual([...seen].sort());
    expect(seen).toEqual(expect.arrayContaining(withdrawn.map((row) => row.id)));
    expect(seen).not.toContain(inquiry.id);
  });

  it('reads the fees of a day in pages, and fees by name, for the nightly money check', async () => {
    const from = Temporal.Instant.from('2031-05-01T00:00:00Z');
    const to = from.add({ hours: 24 });
    const inside = [0, 0, 5].map((minutes) => charge({ chargedAt: from.add({ minutes }) }));
    const outside = [
      charge({ chargedAt: from.subtract({ seconds: 1 }) }),
      charge({ chargedAt: to }),
    ];
    for (const row of [...inside, ...outside]) {
      await value(market, () => store.insertCharge(market, row));
    }
    const seen: FeeCharge[] = [];
    for (;;) {
      const last = seen.at(-1);
      const page = await value(market, () =>
        store.chargesIn(
          market,
          { from, to },
          last === undefined ? null : { at: last.chargedAt, id: last.id },
          2,
        ),
      );
      if (page.length === 0) break;
      seen.push(...page);
    }
    expect(seen.map(({ id }) => id)).toEqual([
      ...inside
        .slice(0, 2)
        .map(({ id }) => id)
        .sort(),
      inside[2]!.id,
    ]);
    const named = (target: MarketContext) =>
      value(target, () =>
        store.chargesNamed(target, {
          ids: [inside[0]!.id, randomUUID()],
          providerRefs: [inside[0]!.providerBalanceTxnRef, outside[1]!.providerBalanceTxnRef],
        }),
      );
    expect((await named(market)).map(({ id }) => id).sort()).toEqual(
      [inside[0]!.id, outside[1]!.id].sort(),
    );
    expect(await named(other)).toEqual([]);
    expect(await value(other, () => store.chargesIn(other, { from, to }, null, 100))).toEqual(
      expect.not.arrayContaining(inside),
    );
  });
});
