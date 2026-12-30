import { randomUUID } from 'node:crypto';
import { ok } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { minimumOrderLimitRepository } from '../../src/modules/sellers/infrastructure/stored-minimum-order-policy';
import { pointsLimitRepository } from '../../src/modules/loyalty/infrastructure/stored-loyalty-policy';
import { promotionLimitRepository } from '../../src/modules/promotions/infrastructure/stored-promotions-policy';
import { deliveryLimitRepository } from '../../src/modules/shipping/infrastructure/stored-delivery-limits';
import type { LimitRepository, LimitVersion } from '../../src/platform/dated-limits';
import { SystemClock } from '../../src/platform/clock/system-clock';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The dated limits of shipping, sellers, promotions and loyalty as the application role, in both Market fixtures: the life
// of a change, what the CHECKs and the guard trigger refuse to everybody, the one chain of changes and
// never a read across Markets. The trigger reads the clock of the database, so the times are today's.

const CHECK = '23514';
const REFUSED = '23001';
const TAKEN = '23505';
const DENIED = '42501';
const REASON = 'Agreed with the finance team.';
const clock = new SystemClock();
const ids = new UuidV7IdGenerator(clock);

const STORES = [
  ['shipping', 'fallback-cap', 5_000n, deliveryLimitRepository],
  ['sellers', 'minimum-order-max', 1_000_000n, minimumOrderLimitRepository],
  ['promotions', 'line-discount-cap', 9_000n, promotionLimitRepository],
  ['loyalty', 'max-return', 3_000n, pointsLimitRepository],
] as const;
const CASES = TEST_MARKETS.flatMap((code) => STORES.map((store) => [code, ...store] as const));

describe.each(CASES)('limits in market %s of %s (database)', (code, schema, setting, max, repo) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const table = `${schema}.limit_versions`;
  let db: Persistence;
  let limits: LimitRepository<string>;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    limits = repo(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  afterEach(async () => {
    // Only the owner can empty the table, and only without its triggers.
    await owner.query(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
    await owner.query(`DELETE FROM ${table}`);
    await owner.query(`ALTER TABLE ${table} ENABLE TRIGGER USER`);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });

  const run = async <T>(target: MarketContext, work: () => Promise<T>): Promise<T> => {
    const result: Result<T, never> = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const outcome = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string; name?: string }) => error.code ?? error.name,
    );
  const change = (values: Partial<LimitVersion> = {}): LimitVersion => {
    const requestedAt = clock.now();
    return {
      id: ids.next<'LimitVersion'>(),
      setting,
      amount: max - 1n,
      amountBefore: max - 2n,
      supersedesId: null,
      reason: REASON,
      requestedAt,
      requestedBy: ids.next<'Account'>(),
      needsApproval: false,
      approvedAt: null,
      approvedBy: null,
      startsAt: requestedAt.add({ hours: 72 }),
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
      ...values,
    };
  };
  /** The raw insert, so that a refusal keeps its SQLSTATE. */
  const insert = (version: LimitVersion, client = sql) =>
    client.query(
      `INSERT INTO ${table} (id, market_id, tenant_id, setting, amount, amount_before, supersedes_id, reason,
         requested_at, requested_by, needs_approval, approved_at, approved_by, starts_at)
       VALUES ($1, $2, 'default', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        version.id,
        market.marketId,
        version.setting,
        version.amount.toString(),
        version.amountBefore.toString(),
        version.supersedesId,
        version.reason,
        version.requestedAt.toString(),
        version.requestedBy,
        version.needsApproval,
        version.approvedAt?.toString() ?? null,
        version.approvedBy,
        version.startsAt?.toString() ?? null,
      ],
    );
  const startsNow = (values: Partial<LimitVersion> = {}) => {
    const requestedAt = clock.now();
    // Down, so it may start at once; or the same step down again after the one it follows.
    const step = values.supersedesId ? 2n : 1n;
    const amounts = { amount: max - step, amountBefore: max - step + 1n };
    return change({ requestedAt, startsAt: requestedAt, ...amounts, ...values });
  };
  const set = (id: string, changes: string, client = sql) =>
    client.query(`UPDATE ${table} SET ${changes} WHERE id = $1`, [id]);
  const CANCEL = `cancelled_at = now(), cancelled_by = '${randomUUID()}', cancel_reason = '${REASON}'`;

  it('stores a change, cancels it and keeps both in the history of its own Market', async () => {
    const version = change();
    await run(market, async () => {
      await limits.lock(market, clock.now());
      await limits.insert(market, version);
    });
    expect(await run(market, () => limits.live(market))).toEqual([version]);
    expect(await run(other, () => limits.live(other))).toEqual([]);
    expect(await run(other, () => limits.find(other, version.id))).toBeNull();

    const decision = {
      cancelledAt: clock.now(),
      cancelledBy: ids.next<'Account'>(),
      cancelReason: REASON,
    };
    await run(market, () => limits.cancel(market, { id: version.id, ...decision }));
    expect(await run(market, () => limits.live(market))).toEqual([]);
    expect(await run(market, () => limits.latest(market, 5))).toEqual([
      { ...version, ...decision },
    ]);
    await expect(
      run(market, () => limits.cancel(market, { id: version.id, ...decision })),
    ).rejects.toMatchObject({ name: 'StaleAggregateError' });
  });

  it('keeps one chain: one change follows another that has started and was not cancelled', async () => {
    const first = startsNow();
    await insert(first);
    expect(await outcome(insert(startsNow()))).toBe(TAKEN);
    const waiting = change({ supersedesId: first.id, amount: max, amountBefore: first.amount });
    await insert(waiting);
    const after = { amount: max - 1n, amountBefore: waiting.amount };
    // One change waits at most, and nothing follows it before its start.
    expect(await outcome(insert(startsNow({ supersedesId: first.id })))).toBe(TAKEN);
    expect(await outcome(insert(startsNow({ ...after, supersedesId: waiting.id })))).toBe(REFUSED);
    await set(waiting.id, CANCEL);
    expect(await outcome(insert(startsNow({ ...after, supersedesId: waiting.id })))).toBe(REFUSED);
    expect(await outcome(insert(startsNow({ supersedesId: first.id })))).toBe('allowed');
  });

  it.each([
    ['above the hard maximum', () => change({ amount: max + 1n })],
    ['below zero', () => change({ amount: -1n })],
    ['of an unknown limit', () => change({ setting: 'no-such-limit' })],
    ['with a short reason', () => change({ reason: 'too short' })],
    ['that waits less than 72 hours', () => change({ startsAt: clock.now().add({ hours: 71 }) })],
    ['without a start or an approval', () => change({ startsAt: null })],
    ['that asks for a second admin', () => change({ needsApproval: true, startsAt: null })],
    ['upwards that starts at once', () => startsNow({ amount: max, amountBefore: max - 1n })],
    ['to the amount in force', () => change({ amountBefore: max - 1n })],
  ])('refuses a change %s', async (_name, version) => {
    expect(await outcome(insert(version(), owner))).toBe(CHECK);
  });

  it('refuses a change that does not say the amount of the one it follows', async () => {
    const first = startsNow();
    await insert(first);
    const wrong = startsNow({ supersedesId: first.id, amountBefore: max });
    expect(await outcome(insert(wrong, owner))).toBe(REFUSED);
  });

  it('refuses a request dated in the past, the future or approved from the start', async () => {
    for (const shift of [{ minutes: -6 }, { minutes: 2 }]) {
      const requestedAt = clock.now().add(shift);
      const version = change({ requestedAt, startsAt: requestedAt });
      expect(await outcome(insert(version, owner))).toBe(REFUSED);
    }
    const approvedAt = clock.now();
    const approved = change({
      needsApproval: true,
      approvedAt,
      approvedBy: ids.next<'Account'>(),
      startsAt: approvedAt.add({ hours: 72 }),
    });
    expect(await outcome(insert(approved, owner))).toBe(REFUSED);
  });

  it('never changes, deletes or cancels a change that has started, the owner included', async () => {
    const started = startsNow();
    await insert(started);
    expect(await outcome(set(started.id, CANCEL, owner))).toBe(REFUSED);
    expect(await outcome(set(started.id, 'amount = amount - 1', owner))).toBe(REFUSED);
    expect(await outcome(owner.query(`DELETE FROM ${table}`))).toBe(REFUSED);
    expect(await outcome(owner.query(`TRUNCATE ${table}`))).toBe(REFUSED);
    expect(await outcome(set(started.id, 'amount = amount - 1'))).toBe(DENIED);
    expect(await outcome(sql.query(`DELETE FROM ${table}`))).toBe(DENIED);
  });

  it('refuses another Market the change of this one as its predecessor', async () => {
    const first = startsNow();
    await insert(first);
    const strange = change({ supersedesId: first.id });
    expect(await outcome(run(other, () => limits.insert(other, strange)))).not.toBe('allowed');
  });

  it('makes the second writer of a Market wait for the first', async () => {
    const order: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const taken = new Promise<void>((resolve) => (locked = resolve));
    const first = run(market, async () => {
      await limits.lock(market, clock.now());
      locked();
      await held;
      order.push('first');
    });
    await taken;
    const second = run(market, async () => {
      await limits.lock(market, clock.now());
      order.push('second');
    });
    await run(other, () => limits.lock(other, clock.now()));
    order.push('other Market');
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['other Market', 'first', 'second']);
  });

  if (schema === 'shipping') {
    it('lets the lowest price of a fleet go up at once, and down only after the wait', async () => {
      const lowest = { setting: 'quote-min', amountBefore: 500n } as const;
      expect(await outcome(insert(startsNow({ ...lowest, amount: 499n })))).toBe(CHECK);
      expect(await outcome(insert(startsNow({ ...lowest, amount: 501n })))).toBe('allowed');
    });
  }

  if (schema === 'promotions') {
    const STAFF = { setting: 'staff-month', amountBefore: 20_000n, amount: 20_001n } as const;
    const APPROVE = `approved_at = now(), approved_by = '${randomUUID()}', starts_at = now() + interval '72 hours'`;

    it('raises what an admin gives alone only with an approval by another admin, 72 hours later', async () => {
      expect(await outcome(insert(change(STAFF)))).toBe(CHECK);
      const version = change({ ...STAFF, needsApproval: true, startsAt: null });
      await run(market, () => limits.insert(market, version));
      const self = `approved_at = now(), approved_by = requested_by, starts_at = now() + interval '72 hours'`;
      expect(await outcome(set(version.id, self))).toBe(CHECK);
      const early = APPROVE.replace('72 hours', '71 hours');
      expect(await outcome(set(version.id, early))).toBe(CHECK);
      const approvedAt = clock.now();
      const approval = {
        approvedAt,
        approvedBy: ids.next<'Account'>(),
        startsAt: approvedAt.add({ hours: 72 }),
      };
      await run(market, () => limits.approve(market, { id: version.id, ...approval }));
      expect(await run(market, () => limits.live(market))).toEqual([{ ...version, ...approval }]);
      expect(await outcome(set(version.id, APPROVE))).toBe(REFUSED);
    });

    it.each([
      ['staff-month', 20_000n, 19_999n, 'allowed'],
      ['new-seller-days', 30n, 31n, 'allowed'],
      ['new-seller-days', 30n, 29n, CHECK],
      ['payment-fee-rate', 165n, 166n, 'allowed'],
      ['payment-fee-fixed', 30n, 29n, CHECK],
      ['cashback-seller-min-rate', 100n, 99n, 'allowed'],
      ['cashback-seller-min-rate', 100n, 101n, 'allowed'],
      ['cashback-max-amount', 5_000n, 5_001n, CHECK],
    ])('%s from %s to %s at once: %s', async (name, amountBefore, amount, answer) => {
      const version = startsNow({ setting: name, amountBefore, amount });
      expect(await outcome(insert(version))).toBe(answer);
    });
  }

  if (schema === 'loyalty') {
    it.each([
      ['correction-max', 50_000n, 50_001n, CHECK],
      ['correction-max', 50_000n, 49_999n, 'allowed'],
      ['correction-staff-month', 20_000n, 20_001n, CHECK],
      ['correction-buyer-month', 2_000n, 2_001n, CHECK],
      ['min-delivery-points', 300n, 299n, CHECK],
      ['min-delivery-points', 300n, 301n, 'allowed'],
      ['min-plan-month-points', 300n, 299n, CHECK],
      ['max-reward', 2_000n, 2_001n, CHECK],
      ['max-reward', 2_000n, 1_999n, 'allowed'],
    ])('%s from %s to %s at once: %s', async (name, amountBefore, amount, answer) => {
      const version = startsNow({ setting: name, amountBefore, amount });
      expect(await outcome(insert(version))).toBe(answer);
    });
  }
});
