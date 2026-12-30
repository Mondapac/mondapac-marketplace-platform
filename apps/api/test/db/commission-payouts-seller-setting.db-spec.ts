import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PAYOUT_SETTINGS } from '../../src/modules/commission-payouts/domain/payout-settings';
import {
  SELLER_RATE_SETTING,
  type SellerSetting,
  type SellerSettingVersion,
} from '../../src/modules/commission-payouts/domain/seller-setting';
import { PrismaSellerSettingRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-seller-setting.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// One seller's own payout terms as dated versions on the real table as the application role, in both Market
// fixtures (ADR-0077): what the guards refuse, one waiting change, a start that is recorded once, and the
// copy of the terms sellers had before. Sellers are new per test, so nothing here meets another spec's rows.

const VERSIONS = 'commission_payouts.seller_setting_versions';
const STARTS = 'commission_payouts.seller_setting_starts';
const OVERRIDES = 'commission_payouts.payout_terms_overrides';
const [DENIED, CHECK, REFUSED, UNIQUE] = ['42501', '23514', '23001', '23505'];
const REASON = 'Agreed with the seller.';
const MIGRATION = join(
  __dirname,
  '../../../../prisma/migrations/20261225191050_payout_terms_versions/migration.sql',
);
const RATES = 'commission_payouts.seller_commission_rates';
const RATES_MIGRATION = join(
  __dirname,
  '../../../../prisma/migrations/20261225191100_seller_rate_versions/migration.sql',
);

describe.each(TEST_MARKETS)("a seller's own payout terms in market %s (database)", (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const now = () => Temporal.Now.instant().round('millisecond');
  const ids = new UuidV7IdGenerator({ now });
  const by = ids.next<'Account'>();
  let db: Persistence;
  let versions: PrismaSellerSettingRepository;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    versions = new PrismaSellerSettingRepository(db.service);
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

  const inUnit = async <T>(work: () => Promise<T>, target: MarketContext = market): Promise<T> => {
    const result: Result<T, never> = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  /** The SQL state, also from under Prisma's error. */
  const codeOf = async (work: Promise<unknown>): Promise<string> => {
    try {
      await work;
      return 'allowed';
    } catch (error) {
      const text = `${(error as { code?: string }).code ?? ''} ${JSON.stringify(error)} ${String(error)}`;
      if (text.startsWith('P2002')) return UNIQUE;
      return [DENIED, CHECK, REFUSED, UNIQUE].find((state) => text.includes(state)) ?? text;
    }
  };

  const firstOf = (
    sellerId: Id<'Seller'>,
    setting: SellerSetting = 'payout-hold-carrier',
    number: number | null = null,
  ): SellerSettingVersion => ({
    id: ids.next<'SellerSettingVersion'>(),
    ...{ sellerId, setting, number, noticeHours: null, startsAt: null, supersedesId: null },
    ...{ createdAt: now(), scheduledBy: null, reason: null, cancelled: null },
  });
  const after = (
    before: SellerSettingVersion,
    over: Partial<SellerSettingVersion> = {},
  ): SellerSettingVersion => ({
    ...before,
    id: ids.next<'SellerSettingVersion'>(),
    ...{ number: 10, noticeHours: 72, startsAt: now().add({ hours: 80 }), createdAt: now() },
    ...{ supersedesId: before.id, scheduledBy: by, reason: REASON },
    ...over,
  });
  const add = (...rows: SellerSettingVersion[]) => inUnit(() => versions.add(market, rows));
  /** The guards stop everybody, so the owner switches them off to set a start back. */
  const startNow = async (id: string) => {
    await owner.query('BEGIN');
    await owner.query(`ALTER TABLE ${VERSIONS} DISABLE TRIGGER USER`);
    await owner.query(
      `UPDATE ${VERSIONS} SET created_at = now() - interval '40 days', starts_at = now() - interval '1 minute' WHERE id = $1`,
      [id],
    );
    await owner.query(`ALTER TABLE ${VERSIONS} ENABLE TRIGGER USER`);
    await owner.query('COMMIT');
  };

  it('stores the first version with the change that follows it, inside its Market', async () => {
    const seller = ids.next<'Seller'>();
    const first = firstOf(seller);
    const change = after(first);
    await add(first, change);
    expect(await inUnit(() => versions.find(market, change.id))).toEqual(change);
    expect(await inUnit(() => versions.live(market, seller, PAYOUT_SETTINGS))).toHaveLength(2);
    expect(await inUnit(() => versions.history(market, seller, PAYOUT_SETTINGS, 10))).toEqual([
      change,
    ]);
    const numbers = await inUnit(() => versions.numbersOf(market, seller));
    expect(numbers['payout-hold-carrier']).toEqual(
      expect.arrayContaining([
        { startsAt: null, value: null },
        { startsAt: change.startsAt, value: 10 },
      ]),
    );
    expect(numbers['payout-days']).toEqual([]);
    expect(await inUnit(() => versions.find(other, change.id), other)).toBeNull();
    expect(await inUnit(() => versions.live(other, seller, PAYOUT_SETTINGS), other)).toEqual([]);
  });

  it('refuses a first version alone, a second waiting change and a wrong value', async () => {
    const seller = ids.next<'Seller'>();
    expect(await codeOf(add(firstOf(seller, 'payout-minimum', 5)))).toBe(REFUSED);

    const first = firstOf(seller);
    const change = after(first);
    await add(first, change);
    expect(await codeOf(add(after(change)))).toBe(REFUSED);
    expect(await codeOf(add(after(first)))).toBe(UNIQUE);
    // The follower must be of the same seller and setting.
    for (const over of [
      { sellerId: ids.next<'Seller'>() },
      { setting: 'payout-hold-seller-click' as const },
    ]) {
      expect(await codeOf(add(after(first, over)))).not.toBe('allowed');
    }

    const wrong: [SellerSetting, number][] = [
      ['commission-rate', -1],
      ['commission-rate', 3001],
      ['payout-days', 0],
      ['payout-days', 128],
      ['payout-time', 1440],
      ['payout-minimum', 0],
      ['payout-hold-carrier', 6],
      ['payout-hold-carrier', 61],
      ['payout-hold-seller-click', 6],
      ['payout-approval', 2],
    ];
    for (const [setting, number] of wrong) {
      const start = firstOf(ids.next<'Seller'>(), setting);
      expect([setting, number, await codeOf(add(start, after(start, { number })))]).toEqual([
        ...[setting, number, CHECK],
      ]);
    }
  });

  it('refuses a start earlier than the wait that was decided, or in the past', async () => {
    const cases: [Partial<SellerSettingVersion>, string][] = [
      [{ noticeHours: 72, startsAt: now().add({ hours: 71 }) }, CHECK],
      [{ noticeHours: 720, startsAt: now().add({ hours: 719 }) }, CHECK],
      [{ noticeHours: 24, startsAt: now().add({ hours: 800 }) }, CHECK],
      [{ noticeHours: 0, startsAt: now().subtract({ hours: 1 }) }, REFUSED],
      [{ noticeHours: 0, startsAt: now().add({ minutes: 2 }) }, 'allowed'],
    ];
    for (const [over, expected] of cases) {
      const first = firstOf(ids.next<'Seller'>());
      expect(await codeOf(add(first, after(first, over)))).toBe(expected);
    }
  });

  it('cancels a waiting change once, and nothing else can be changed or deleted', async () => {
    const first = firstOf(ids.next<'Seller'>());
    const change = after(first);
    await add(first, change);
    const cancel = () =>
      inUnit(() => versions.cancel(market, change.id, { at: now(), by, reason: REASON }));
    expect((await Promise.all([cancel(), cancel()])).sort()).toEqual([false, true]);
    // Its place is free again.
    const next = after(first);
    await add(next);
    await startNow(next.id);
    expect(
      await codeOf(
        inUnit(() => versions.cancel(market, next.id, { at: now(), by, reason: REASON })),
      ),
    ).not.toBe('allowed');
    const set = `UPDATE ${VERSIONS} SET number = 60 WHERE id = $1`;
    expect(await codeOf(sql.query(set, [next.id]))).toBe(DENIED);
    expect(await codeOf(owner.query(set, [next.id]))).toBe(REFUSED);
    const remove = `DELETE FROM ${VERSIONS} WHERE id = $1`;
    expect(await codeOf(sql.query(remove, [change.id]))).toBe(DENIED);
    expect(await codeOf(owner.query(remove, [change.id]))).toBe(REFUSED);
    expect(await codeOf(owner.query(`TRUNCATE ${VERSIONS} CASCADE`))).toBe(REFUSED);
  });

  it('records a start once, and says who keeps a value of their own', async () => {
    const [own, back, plain] = [1, 2, 3].map(() => ids.next<'Seller'>()) as [
      Id<'Seller'>,
      Id<'Seller'>,
      Id<'Seller'>,
    ];
    const start = async (sellerId: Id<'Seller'>) => {
      const first = firstOf(sellerId);
      const change = after(first);
      await add(first, change);
      await startNow(change.id);
      return change;
    };
    const started = await start(own);
    // This one goes back to the Market's value later, so a change of the Market reaches it after all.
    await add(after(await start(back), { number: null }));
    await add(...((first) => [first, after(first)])(firstOf(plain)));

    const waiting = await inUnit(() => versions.startedUnrecorded(market, now(), 500));
    expect(waiting.map(({ id }) => id)).toContain(started.id);
    const record = () => inUnit(() => versions.recordStart(market, started.id, now()));
    expect((await Promise.all([record(), record()])).sort()).toEqual([false, true]);
    const left = await inUnit(() => versions.startedUnrecorded(market, now(), 500));
    expect(left.map(({ id }) => id)).not.toContain(started.id);
    expect(
      await codeOf(
        sql.query(`UPDATE ${STARTS} SET recorded_at = now() WHERE version_id = $1`, [started.id]),
      ),
    ).toBe(DENIED);

    const keeping = await inUnit(() => versions.keepingOwn(market, 'payout-hold-carrier', now()));
    expect([own, back, plain].map((id) => keeping.has(id))).toEqual([true, false, false]);
  });

  it('copies the terms sellers had before, one first version for each value, and closes the old table', async () => {
    const seller = ids.next<'Seller'>();
    const text = readFileSync(MIGRATION, 'utf8');
    const copy = /INSERT INTO "commission_payouts"\."seller_setting_versions"[^;]+;/.exec(text)![0];
    await owner.query('BEGIN');
    try {
      await owner.query(`ALTER TABLE ${VERSIONS} DISABLE TRIGGER USER`);
      await owner.query(`DELETE FROM ${OVERRIDES}`);
      await owner.query(
        `INSERT INTO ${OVERRIDES} (market_id, seller_id, tenant_id, version, updated_at, updated_by,
           schedule_weekdays, minimum_minor, approval_mode)
         VALUES ($1, $2, $3, 4, now(), $4, 17, 7500, 'AUTO')`,
        [market.marketId, seller, market.tenantId, by],
      );
      await owner.query(copy);
      const { rows } = await owner.query(
        `SELECT setting, number, starts_at, scheduled_by FROM ${VERSIONS} WHERE seller_id = $1 ORDER BY setting`,
        [seller],
      );
      const first = { starts_at: null, scheduled_by: null };
      expect(rows).toEqual([
        { setting: 'payout-approval', number: '0', ...first },
        { setting: 'payout-days', number: '17', ...first },
        { setting: 'payout-minimum', number: '7500', ...first },
      ]);
    } finally {
      await owner.query('ROLLBACK');
    }
    expect(await codeOf(sql.query(`DELETE FROM ${OVERRIDES} WHERE seller_id = $1`, [seller]))).toBe(
      DENIED,
    );
  });

  it("keeps a seller's rate beside its payout terms, and reads the rates of many sellers at once", async () => {
    const [own, plain] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
    const first = firstOf(own, SELLER_RATE_SETTING);
    const change = after(first, { number: 1200 });
    await add(first, change);
    const hold = firstOf(own);
    await add(hold, after(hold));
    await startNow(change.id);
    const later = after(change, { number: null });
    await add(later);

    const rates = await inUnit(() => versions.ratesOf(market, [own, plain]));
    expect([...rates.keys()]).toEqual([own]);
    const all = await inUnit(() => versions.ratesOf(market, null));
    expect(all.get(own)).toHaveLength(3);
    expect(all.has(plain)).toBe(false);
    expect(
      rates
        .get(own)!
        .map(({ value }) => value)
        .sort(),
    ).toEqual([1200, null, null]);
    expect((await inUnit(() => versions.ratesOf(other, [own]), other)).size).toBe(0);
    const live = await inUnit(() => versions.live(market, own, [SELLER_RATE_SETTING]));
    expect(live.map(({ setting }) => setting)).toEqual(Array(3).fill(SELLER_RATE_SETTING));
    expect(
      await inUnit(() => versions.history(market, own, [SELLER_RATE_SETTING], 10)),
    ).toHaveLength(2);
    // Its own today, but not for long: the page counts it, a change of the general rate reaches it.
    const having = await inUnit(() => versions.havingOwn(market, SELLER_RATE_SETTING, now()));
    const keeping = await inUnit(() => versions.keepingOwn(market, SELLER_RATE_SETTING, now()));
    expect([having.has(own), having.has(plain), keeping.has(own)]).toEqual([true, false, false]);
    const waiting = await inUnit(() => versions.waiting(market, SELLER_RATE_SETTING, now()));
    expect(waiting.find(({ version }) => version.id === later.id)).toMatchObject({ before: 1200 });
  });

  it('copies the rates sellers had before, zero too', async () => {
    const [seller, free] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
    const text = readFileSync(RATES_MIGRATION, 'utf8');
    const copy = /INSERT INTO "commission_payouts"\."seller_setting_versions"[^;]+;/.exec(text)![0];
    await owner.query('BEGIN');
    try {
      await owner.query(`ALTER TABLE ${VERSIONS} DISABLE TRIGGER USER`);
      await owner.query(`DELETE FROM ${RATES}`);
      for (const [sellerId, rate] of [
        [seller, 1250],
        [free, 0],
      ] as const) {
        await owner.query(
          `INSERT INTO ${RATES} (market_id, seller_id, tenant_id, rate_bps, updated_at, updated_by)
           VALUES ($1, $2, $3, $4, now(), $5)`,
          [market.marketId, sellerId, market.tenantId, rate, by],
        );
      }
      await owner.query(copy);
      const { rows } = await owner.query(
        `SELECT seller_id, setting, number, starts_at, scheduled_by FROM ${VERSIONS}
         WHERE seller_id = ANY($1::uuid[]) ORDER BY number DESC`,
        [[seller, free]],
      );
      const first = { setting: SELLER_RATE_SETTING, starts_at: null, scheduled_by: null };
      expect(rows).toEqual([
        { seller_id: seller, number: '1250', ...first },
        { seller_id: free, number: '0', ...first },
      ]);
    } finally {
      await owner.query('ROLLBACK');
    }
  });
});
