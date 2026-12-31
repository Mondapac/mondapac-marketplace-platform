import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { checkMoney } from '../../src/modules/commission-payouts/application/money-check-flow';
import type { MoneyCheckDependencies } from '../../src/modules/commission-payouts/application/payout-dependencies';
import type { MoneyCheckRun } from '../../src/modules/commission-payouts/application/ports/money-check.repository';
import {
  coverageKey,
  dayWindow,
  STRIPE_CHECKS,
  type FoundDifference,
} from '../../src/modules/commission-payouts/domain/money-check';
import {
  moveTo,
  openPayout,
  type Payout,
} from '../../src/modules/commission-payouts/domain/payout';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaMoneyCheckRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-money-check.repository';
import { PrismaPayoutCursorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-cursor.repository';
import { PrismaPayoutHoldRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-hold.repository';
import { PrismaPayoutRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { RecordingSecurityEvents } from '../support/commission-payouts-dispute-fakes';
import { ScriptedMoneySource } from '../support/commission-payouts-money-check-fakes';
import { FixedPayoutPolicy, ScriptedPayments } from '../support/commission-payouts-payout-fakes';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The nightly money check on PostgreSQL (accounting 1.3), as the application role, for both Market
// fixtures: the runs and the differences with their CHECKs, guards, indexes and grants, the reads of
// the payouts, and one night on the real stores with only payments' answers scripted. The days are
// years away from those of the other specs, which share the database.

const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const RESTRICT = '23001';
const UNIQUE = '23505';
const ZONES = { AU: 'Australia/Sydney', ZZ: 'Asia/Tokyo' };
const DAY = Temporal.PlainDate.from('2031-03-10');

const codeOf = async (statement: Promise<unknown>): Promise<string | null> => {
  try {
    await statement;
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown';
  }
};

describe.each(TEST_MARKETS)('money check in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const zone = ZONES[code];
  const T0 = dayWindow(DAY, zone).to.add({ hours: 4 });
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let store: PrismaMoneyCheckRepository;
  let payouts: PrismaPayoutRepository;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaMoneyCheckRepository(db.service);
    payouts = new PrismaPayoutRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  beforeEach(() => clock.set(T0));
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
  const difference = (over: Partial<FoundDifference> = {}): FoundDifference => ({
    check: 'refunds',
    kind: 'amount',
    subjectType: 'refund',
    subjectRef: randomUUID(),
    providerRef: 're_1',
    sellerIds: [],
    orderId: null,
    ours: { amountMinor: 100n, currency, state: 'succeeded' },
    stripe: { amountMinor: 90n, currency, state: 'succeeded' },
    ...over,
  });
  const insert = (found: FoundDifference, at = T0, day = DAY) => {
    const id = ids.next<'MoneyDifference'>();
    return value(market, () => store.insertDifferences(market, [{ ...found, id }], day, at));
  };
  const read = (found: FoundDifference, target = market) =>
    value(target, () => store.differencesOf(target, found.check, [found.subjectRef]));
  const run = (over: Partial<MoneyCheckRun> = {}): MoneyCheckRun => ({
    id: ids.next<'MoneyCheckRun'>(),
    check: 'refunds',
    day: DAY,
    ...dayWindow(DAY, zone),
    outcome: { state: 'done', compared: 3, found: 0, truncated: false },
    startedAt: T0,
    finishedAt: T0.add({ seconds: 5 }),
    ...over,
  });

  it('keeps the runs: what a day is covered by, what failed, and the first day', async () => {
    // A day of this Market's own.
    const early = DAY.subtract({ days: code === 'AU' ? 400 : 401 });
    const failed = DAY.add({ days: 1 });
    for (const one of [
      run({ day: early, ...dayWindow(early, zone) }),
      run(),
      run({ startedAt: T0.add({ hours: 1 }), finishedAt: T0.add({ hours: 1 }) }),
      run({
        day: failed,
        ...dayWindow(failed, zone),
        startedAt: T0.add({ hours: 2 }),
        finishedAt: T0.add({ hours: 2 }),
        outcome: { state: 'not-run', reason: 'provider-unavailable' },
      }),
    ]) {
      await value(market, () => store.insertRun(market, one));
    }
    const coverage = await value(market, () => store.coverage(market));
    expect(coverage.get(coverageKey('refunds', DAY))?.toString()).toBe(
      T0.add({ hours: 1 }).toString(),
    );
    expect(coverage.has(coverageKey('refunds', failed))).toBe(false);
    const firstDays = await value(market, () => store.firstDays(market));
    expect(firstDays.get('refunds')?.toString()).toBe(early.toString());
    expect(firstDays.has('disputes')).toBe(false);
    const failedSince = (since: Temporal.Instant, target = market) =>
      value(target, () => store.hasFailedSince(target, 'refunds', since));
    expect(await failedSince(T0)).toBe(true);
    expect(await failedSince(T0.add({ hours: 3 }))).toBe(false);
    expect(
      (await value(other, () => store.coverage(other))).get(coverageKey('refunds', early)),
    ).toBeUndefined();
  });

  it('refuses a run that says two things, and any change of one', async () => {
    const one = run();
    await value(market, () => store.insertRun(market, one));
    const copy = (columns: string, values: string) =>
      codeOf(
        sql.query(
          `INSERT INTO commission_payouts.money_check_runs (market_id, id, tenant_id, check_name, day,
             day_from, day_to, started_at, finished_at, ${columns})
           SELECT market_id, gen_random_uuid(), tenant_id, check_name, day, day_from, day_to,
             started_at, finished_at, ${values}
             FROM commission_payouts.money_check_runs WHERE id = $1`,
          [one.id],
        ),
      );
    const columns = 'state, reason_code, compared, found, truncated';
    expect(await copy(columns, `'match', NULL, 3, 0, false`)).toBeNull();
    for (const values of [
      `'match', NULL, 3, 1, false`,
      `'match', NULL, 3, NULL, false`,
      `'match', 'no-key', 3, 0, false`,
      `'differences', NULL, 3, 0, false`,
      `'not-run', NULL, NULL, NULL, false`,
      `'not-run', 'no-key', 3, 0, false`,
      `'not-run', 'other', NULL, NULL, false`,
      `'green', NULL, 3, 0, false`,
    ]) {
      expect([values, await copy(columns, values)]).toEqual([values, CHECK]);
    }
    for (const statement of [
      `UPDATE commission_payouts.money_check_runs SET found = 0 WHERE id = '${one.id}'`,
      `DELETE FROM commission_payouts.money_check_runs WHERE id = '${one.id}'`,
    ]) {
      expect(await codeOf(sql.query(statement))).toBe(NO_PRIVILEGE);
      expect(await codeOf(owner.query(statement))).toBe(RESTRICT);
    }
    expect(await codeOf(owner.query('TRUNCATE commission_payouts.money_check_runs'))).toBe(
      RESTRICT,
    );
  });

  it('keeps a difference as found, moves when it was seen, and lets it go once', async () => {
    const seller = ids.next<'Seller'>();
    const found = difference({ sellerIds: [seller], orderId: randomUUID() });
    await insert(found);
    const [row] = await read(found);
    expect(row).toMatchObject({ ...found, goneAt: null, closedAt: null });
    expect(await read(found, other)).toEqual([]);

    const later = T0.add({ hours: 24 });
    const next = DAY.add({ days: 1 });
    const again = later.add({ hours: 24 });
    await value(market, () => store.foundAgain(market, [row!], next, again));
    // An older day found it too: the last day stays.
    await value(market, () => store.foundAgain(market, [row!], DAY, again.add({ hours: 1 })));
    const [back] = await read(found);
    expect(back).toMatchObject({ id: row!.id, goneAt: null });
    expect(back!.lastDay.toString()).toBe(next.toString());
    expect(back!.lastFoundAt.toString()).toBe(again.add({ hours: 1 }).toString());

    const live = (before: Temporal.Instant) =>
      value(market, () => store.liveNotSeenSince(market, STRIPE_CHECKS, before, 1000));
    expect((await live(again)).map(({ id }) => id)).not.toContain(row!.id);
    expect((await live(again.add({ hours: 2 }))).map(({ id }) => id)).toContain(row!.id);

    // Read before it was seen again: it stays. Read since: it is over, and back it is another row.
    const end = again.add({ hours: 2 });
    await value(market, () => store.markGone(market, [row!], end));
    expect(await read(found)).toHaveLength(1);
    await value(market, () => store.markGone(market, [back!], end));
    expect(await read(found)).toEqual([]);
    // Another pass that still held it live does not take it for stored.
    await expect(
      value(market, () => store.foundAgain(market, [back!], next, end.add({ hours: 1 }))),
    ).rejects.toThrow('went while it was found');
    for (const change of ['gone_at = NULL', `gone_at = gone_at + interval '1 second'`]) {
      const revive = `UPDATE commission_payouts.money_check_differences SET ${change} WHERE id = $1`;
      expect(await codeOf(sql.query(revive, [row!.id]))).toBe(RESTRICT);
    }
    await insert(found, end);
    expect(await read(found)).toHaveLength(1);
  });

  it('refuses a difference that is stored as gone or closed from the start', async () => {
    const found = difference();
    await insert(found);
    const [row] = await read(found);
    for (const [column, set] of [
      ['gone_at', 'now()'],
      ['closed_at', 'now()'],
    ]) {
      const copy = `INSERT INTO commission_payouts.money_check_differences
         SELECT (jsonb_populate_record(d, jsonb_build_object('id', gen_random_uuid(),
           'subject_ref', 'other', '${column}', ${set}))).*
           FROM commission_payouts.money_check_differences d WHERE id = $1`;
      expect([column, await codeOf(sql.query(copy, [row!.id]))]).toEqual([column, RESTRICT]);
    }
  });

  it('lets one set of values be the live one, and the same values be one row', async () => {
    const found = difference({ providerRef: null });
    await insert(found);
    await expect(insert(found)).rejects.toThrow();
    const grown = { ...found, stripe: { amountMinor: 80n, currency, state: 'succeeded' } };
    await expect(insert(grown)).rejects.toThrow();
    const [row] = await read(found);
    await value(market, async () => {
      await store.markGone(market, [row!], T0);
      await store.insertDifferences(
        market,
        [{ ...grown, id: ids.next<'MoneyDifference'>() }],
        DAY,
        T0,
      );
    });
    const [live] = await read(found);
    expect(live).toMatchObject({ stripe: { amountMinor: 80n } });
    expect(
      await codeOf(
        owner.query(
          `INSERT INTO commission_payouts.money_check_differences
             SELECT (jsonb_populate_record(d, jsonb_build_object('id', gen_random_uuid()))).*
               FROM commission_payouts.money_check_differences d WHERE id = $1`,
          [live!.id],
        ),
      ),
    ).toBe(UNIQUE);
  });

  it('refuses a difference that is none, or that says more than ids, states and money', async () => {
    const side = (amountMinor: bigint, state: string | null = null, of = currency) => ({
      amountMinor,
      currency: of,
      state,
    });
    const BOOKS = {
      check: 'seller-ledger',
      kind: 'journal-cash',
      subjectType: 'payout',
      providerRef: null,
    } as const;
    const good: Partial<FoundDifference>[] = [
      { kind: 'only-at-stripe', ours: null },
      { kind: 'only-here', stripe: null, providerRef: null },
      { kind: 'unreadable', ours: null, stripe: null, providerRef: 'txn_1' },
      { kind: 'state', ours: side(1n, 'none'), stripe: side(1n, 'executed') },
      { kind: 'payout-amount', ours: side(1n), stripe: side(1n, null, 'EUR') },
      { kind: 'account', ours: side(1n), stripe: side(1n) },
      {
        check: 'disputes',
        kind: 'amount',
        subjectType: 'dispute',
        subjectRef: randomUUID(),
        providerRef: 'dp_1',
        ours: side(1n, 'taken'),
        stripe: side(2n, 'taken'),
      },
      {
        check: 'disputes',
        kind: 'only-at-stripe',
        subjectType: 'stripe-object',
        subjectRef: 'du_1',
        providerRef: 'du_1',
        ours: null,
        stripe: side(2n, 'taken'),
      },
      // A book of ours that is wrong can be below zero.
      { ...BOOKS, ours: side(-5n), stripe: side(0n) },
      {
        ...BOOKS,
        check: 'store-credit',
        kind: 'credit-lots',
        subjectType: 'wallet-account',
        ours: side(1n),
        stripe: side(2n),
      },
      {
        ...BOOKS,
        check: 'commission-rewards',
        kind: 'reward-entries',
        subjectType: 'commission-reward',
        ours: side(1n),
        stripe: side(2n),
      },
    ];
    for (const over of good) {
      expect([over.kind, await insert(difference(over)).then(() => 'stored')]).toEqual([
        over.kind,
        'stored',
      ]);
    }
    const bad: Partial<FoundDifference>[] = [
      { kind: 'only-at-stripe' },
      { kind: 'only-here' },
      { kind: 'amount', stripe: side(100n) },
      { kind: 'state' },
      { kind: 'currency' },
      { kind: 'reversed', stripe: null },
      { ours: side(-1n) },
      { subjectRef: 'Jane Citizen, 1 Main St' },
      { providerRef: 'acct_1234' },
      { ours: side(1n, 'Card declined by the bank') },
      { kind: 'other' as never },
      { check: 'other' as never },
      { check: 'disputes', kind: 'journal-cash' },
      { subjectType: 'buyer' as never },
      // The kinds and subjects of a book check are its own, and it knows no Stripe object.
      { check: 'seller-ledger' },
      { check: 'seller-ledger', kind: 'journal-cash', subjectType: 'payout' },
      { kind: 'order-paid' },
      { ...BOOKS, kind: 'reward-entries' },
      { ...BOOKS, subjectType: 'refund' },
      { ...BOOKS, ours: side(1n), stripe: null },
      { ...BOOKS, ours: side(1n), stripe: side(1n) },
      { ...BOOKS, ours: side(1n), stripe: side(2n, null, 'EUR') },
      { ...BOOKS, ours: side(1n, 'paid'), stripe: side(2n) },
    ];
    for (const over of bad) {
      await expect(insert(difference(over))).rejects.toThrow();
    }
  });

  it('refuses every change of what was found, by any role', async () => {
    const found = difference();
    await insert(found);
    const [row] = await read(found);
    const set = (assignment: string, client = owner) =>
      codeOf(
        client.query(
          `UPDATE commission_payouts.money_check_differences SET ${assignment} WHERE id = $1`,
          [row!.id],
        ),
      );
    expect(await set('stripe_minor = 100', sql)).toBe(NO_PRIVILEGE);
    // Closing says all three things or nothing (accounting 1.4 gave the application the columns).
    expect(await set(`closed_at = last_found_at`, sql)).toBe(CHECK);
    expect(await set(`gone_at = NULL, first_day = last_day`, sql)).toBe(NO_PRIVILEGE);
    for (const change of [
      'stripe_minor = 1',
      `seller_id = gen_random_uuid()`,
      `first_day = first_day - 1`,
      `last_day = last_day - 1`,
      `last_found_at = last_found_at - interval '1 second'`,
    ]) {
      expect([change, await set(change)]).toEqual([change, RESTRICT]);
    }
    expect(await set(`closed_at = last_found_at`)).toBe(CHECK);
    const close = (reason: string) =>
      set(
        `closed_at = last_found_at, closed_by = gen_random_uuid(), close_reason = '${reason}'`,
        sql,
      );
    expect(await close('cause-found')).toBe(CHECK);
    expect(await close('expected')).toBeNull();
    // Closed for good; that it was seen again still moves.
    for (const change of [
      'closed_at = NULL, closed_by = NULL, close_reason = NULL',
      'gone_at = now()',
    ]) {
      expect([change, await set(change)]).toEqual([change, RESTRICT]);
    }
    await value(market, () => store.foundAgain(market, [row!], DAY, T0.add({ hours: 5 })));
    await value(market, () => store.markGone(market, [row!], T0.add({ hours: 6 })));
    const [closed] = await read(found);
    expect(closed).toMatchObject({ goneAt: null });
    expect(closed!.closedAt).not.toBeNull();
    expect(closed!.lastFoundAt.toString()).toBe(T0.add({ hours: 5 }).toString());
    for (const statement of [
      `DELETE FROM commission_payouts.money_check_differences WHERE id = '${row!.id}'`,
      'TRUNCATE commission_payouts.money_check_differences',
    ]) {
      expect(await codeOf(sql.query(statement))).toBe(NO_PRIVILEGE);
      expect(await codeOf(owner.query(statement))).toBe(RESTRICT);
    }
  });

  describe('with payouts', () => {
    const at = dayWindow(DAY, zone).from.add({ hours: 10 });
    /** A payout stored on its way, and given up as not sent at `at`. */
    const notSent = async (): Promise<Payout> => {
      const items = [{ sellerOrderId: ids.next<'SellerOrder'>(), amount: 20_000n }];
      const opened = openPayout({
        id: ids.next<'Payout'>(),
        sellerId: ids.next<'Seller'>(),
        currency,
        items,
        netted: 0n,
        approvalMode: 'AUTO',
        firstPayout: false,
        minimum: 1n,
        slotAt: at,
        now: at,
      });
      const ended = moveTo(opened, 'not-sent', at, { outcomeCode: 'not-sent.abandoned' });
      await value(market, () => payouts.insert(market, opened, items));
      expect(await value(market, () => payouts.change(market, opened, ended))).toBe(true);
      return ended;
    };

    it('reads the payouts of a day, those not sent, and their late transfers', async () => {
      const payout = await notSent();
      const { from, to } = dayWindow(DAY, zone);
      const posted = (start: Temporal.Instant, end: Temporal.Instant, target = market) =>
        value(target, () => payouts.idsPostedIn(target, start, end));
      expect(await posted(from, to)).toContain(payout.id);
      expect(await posted(to, to.add({ hours: 24 }))).not.toContain(payout.id);
      expect(await posted(from, to, other)).not.toContain(payout.id);
      expect(await value(market, () => payouts.idsNotSentSince(market, from))).toContain(payout.id);
      expect(await value(market, () => payouts.idsNotSentSince(market, to))).not.toContain(
        payout.id,
      );
      expect(
        (await value(market, () => payouts.findMany(market, [payout.id, ids.next()]))).map(
          ({ id }) => id,
        ),
      ).toEqual([payout.id]);
      expect(await value(other, () => payouts.findMany(other, [payout.id]))).toEqual([]);
      expect((await value(market, () => payouts.lateTransfersOf(market, [payout.id]))).size).toBe(
        0,
      );
    });

    it('does a night: the difference, the hold and the run together or not at all, then the posting', async () => {
      const payout = await notSent();
      const transferExecutionId = ids.next<'TransferExecution'>();
      const payments = new ScriptedPayments();
      const transfer = {
        instructionKey: payout.id,
        state: 'executed' as const,
        amountMinor: payout.transfer,
        currency,
        reversedMinor: 0n,
      };
      payments.transfers.set(payout.id, { ...transfer, transferExecutionId });
      payments.stored.set(transferExecutionId, { ...transfer, sellerId: payout.sellerId });
      const security = new RecordingSecurityEvents();
      const entries: AuditEntry[] = [];
      let auditFails = true;
      const holds = new PrismaPayoutHoldRepository(db.service);
      const deps = {
        unitOfWork: db.unitOfWork,
        payouts,
        cursors: new PrismaPayoutCursorRepository(db.service),
        ledger: new PrismaLedgerRepository(db.service),
        holds,
        payoutPolicy: new FixedPayoutPolicy(ZONES, { AU: 'AUD', ZZ: 'JPY' }),
        payments,
        securityEvents: security,
        audit: {
          record: (_context: CallContext, entry: AuditEntry) => {
            if (auditFails) return Promise.reject(new Error('audit is away'));
            entries.push(entry);
            return Promise.resolve();
          },
        },
        ids,
        clock,
        moneyChecks: store,
        moneySource: new ScriptedMoneySource(),
      } as unknown as MoneyCheckDependencies;
      const system = testCallContext(market, 'system', 'cpm-db-system');
      const found = () => read(difference({ check: 'seller-transfers', subjectRef: payout.id }));
      const heldNow = () =>
        value(market, () =>
          holds.listForSeller(market, payout.sellerId, { activeOnly: true, limit: 10 }),
        );
      const covered = async () =>
        (await value(market, () => store.coverage(market))).has(
          coverageKey('seller-transfers', DAY),
        );

      // The unit breaks between the difference and its hold: nothing of it stays, the day is due.
      // Nor is the transfer posted: from then on both books would agree and nobody would know.
      expect((await checkMoney(deps, system)).ok).toBe(false);
      expect(await found()).toEqual([]);
      expect(await heldNow()).toEqual([]);
      expect(await covered()).toBe(false);
      expect(await value(market, () => payouts.findLateTransfer(market, payout.id))).toBeNull();

      // Meanwhile Stripe took a part of it back.
      auditFails = false;
      payments.transfers.set(payout.id, {
        ...transfer,
        transferExecutionId,
        reversedMinor: 5_000n,
      });
      payments.stored.set(transferExecutionId, {
        ...transfer,
        sellerId: payout.sellerId,
        reversedMinor: 5_000n,
      });
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      expect(await checkMoney(deps, system)).toMatchObject({
        ok: true,
        value: { posted: 1, failed: 0 },
      });
      const [row] = await found();
      expect(row).toMatchObject({
        kind: 'payout-state',
        sellerIds: [payout.sellerId],
        ours: { amountMinor: 20_000n, state: 'not-sent' },
        stripe: { amountMinor: 20_000n, state: 'executed' },
      });
      expect(await heldNow()).toMatchObject([
        { reason: 'admin-review', origin: 'system', sourceRef: row!.id },
      ]);
      expect(entries).toHaveLength(1);
      expect(await covered()).toBe(true);
      expect(await value(market, () => payouts.findLateTransfer(market, payout.id))).toMatchObject({
        transferExecutionId,
        amount: 20_000n,
        returned: 5_000n,
      });

      // The next night both books agree: the difference is gone, the hold stays.
      clock.advance(Temporal.Duration.from({ hours: 24 }));
      expect(await checkMoney(deps, system)).toMatchObject({ ok: true });
      expect(await found()).toEqual([]);
      expect(await heldNow()).toHaveLength(1);
    }, 60_000);
  });
});
