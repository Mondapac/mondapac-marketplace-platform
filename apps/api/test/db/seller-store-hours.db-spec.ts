import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { StoreHours } from '../../src/modules/sellers/domain/store-hours';
import { PrismaStoreHoursRepository } from '../../src/modules/sellers/infrastructure/prisma-store-hours.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// A store's hours on PostgreSQL (ADR-0064), for both Market fixtures: the save whole, two members at
// once, a refused save that rolls back, isolation by seller and Market, and the CHECKs. As the
// application role; the rows are removed as the owner at the end.

const AT = Temporal.Instant.from('2027-01-05T02:00:00Z');
const FROM = Temporal.PlainDate.from('2027-01-05');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

const HOURS: StoreHours = {
  week: [
    { startDay: 1, startMinute: 540, lengthMinutes: 480 },
    { startDay: 7, startMinute: 1320, lengthMinutes: 360 },
  ],
  specialDays: [
    { date: Temporal.PlainDate.from('2027-03-20'), periods: [], label: 'Eid' },
    {
      date: Temporal.PlainDate.from('2027-03-21'),
      periods: [
        { startMinute: 600, lengthMinutes: 60 },
        { startMinute: 720, lengthMinutes: 60 },
      ],
      label: null,
    },
  ],
};
const MARKET_ONLY: StoreHours = { week: null, specialDays: [] };

describe.each(TEST_MARKETS)("a store's hours in market %s (database)", (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const by = uuid7() as Id<'Account'>;
  const created: string[] = [];
  let persistence: Persistence;
  let store: PrismaStoreHoursRepository;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    persistence = createPersistence();
    store = new PrismaStoreHoursRepository(persistence.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await Promise.all([sql.connect(), owner.connect()]);
  });
  afterAll(async () => {
    for (const table of [
      'store_special_day_periods',
      'store_special_days',
      'store_hours_periods',
      'store_hours',
      'seller_files',
    ]) {
      await owner.query(`DELETE FROM sellers.${table} WHERE seller_id = ANY($1::uuid[])`, [
        created,
      ]);
    }
    await Promise.all([sql.end(), owner.end(), persistence.close()]);
  });

  async function insertSeller(): Promise<Id<'Seller'>> {
    const sellerId = uuid7();
    created.push(sellerId);
    await sql.query(
      `INSERT INTO sellers.seller_files
         (seller_id, market_id, tenant_id, origin, approval_required_at_registration,
          draft_complete, last_changed_at, version, created_at)
       VALUES ($1, $2, $3, 'self', true, false, now(), 1, now())`,
      [sellerId, market.marketId, market.tenantId],
    );
    return sellerId as Id<'Seller'>;
  }

  /** One save in a unit of its own; `refuse` rolls it back, as a failed check does. */
  async function save(
    sellerId: Id<'Seller'>,
    expectedVersion: number,
    hours: StoreHours,
    refuse = false,
  ): Promise<boolean> {
    const result = await persistence.unitOfWork.run<null, { readonly code: string }>(
      market,
      async () => {
        const claimed = await store.claim(market, sellerId, { expectedVersion, by, at: AT });
        if (!claimed) return { ok: false as const, error: { code: 'stale' as const } };
        await store.replace(market, sellerId, hours);
        return refuse
          ? { ok: false as const, error: { code: 'refused' as const } }
          : { ok: true as const, value: null };
      },
    );
    return result.ok;
  }

  async function find(sellerId: Id<'Seller'>, target = market, from = FROM) {
    const result = await persistence.unitOfWork.run(
      target,
      async () => ({
        ok: true as const,
        value: await store.findMany(target, [sellerId], from),
      }),
      { readOnly: true },
    );
    return result.ok ? result.value.get(sellerId) : undefined;
  }

  it('keeps a save whole, replaces it whole, and refuses a stale one', async () => {
    const seller = await insertSeller();
    expect(await find(seller)).toBeUndefined();
    expect(await save(seller, 0, HOURS)).toBe(true);
    const found = await find(seller);
    expect({ ...found, specialDays: undefined }).toEqual({
      version: 1,
      hoursVersion: 1,
      week: HOURS.week,
      specialDays: undefined,
    });
    expect(found!.specialDays.map((day) => ({ ...day, date: day.date.toString() }))).toEqual(
      HOURS.specialDays.map((day) => ({ ...day, date: day.date.toString() })),
    );
    expect(await save(seller, 0, MARKET_ONLY)).toBe(false);
    expect(await save(seller, 1, MARKET_ONLY)).toBe(true);
    expect(await find(seller)).toEqual({ version: 2, hoursVersion: 2, ...MARKET_ONLY });
  });

  it('leaves out the special days before the date asked for', async () => {
    const seller = await insertSeller();
    await save(seller, 0, HOURS);
    const later = await find(seller, market, Temporal.PlainDate.from('2027-03-21'));
    expect(later!.specialDays.map(({ date }) => date.toString())).toEqual(['2027-03-21']);
  });

  it('keeps one of two members saving at once, the first time and later', async () => {
    const seller = await insertSeller();
    for (const version of [0, 1]) {
      const answers = await Promise.all([
        save(seller, version, HOURS),
        save(seller, version, MARKET_ONLY),
      ]);
      expect([...answers].sort()).toEqual([false, true]);
      const found = await find(seller);
      expect(found!.hoursVersion).toBe(version + 1);
      // Whole from one of the two, never a mix.
      expect([found!.week === null, found!.specialDays.length]).toEqual(
        answers[0] ? [false, 2] : [true, 0],
      );
    }
  });

  it('leaves nothing of a refused save', async () => {
    const seller = await insertSeller();
    expect(await save(seller, 0, HOURS, true)).toBe(false);
    expect(await find(seller)).toBeUndefined();
  });

  it('never reads or changes another store, or the same store from another Market', async () => {
    const [mine, theirs] = [await insertSeller(), await insertSeller()];
    await save(mine, 0, HOURS);
    await save(theirs, 0, HOURS);
    await save(mine, 1, MARKET_ONLY);
    expect(await find(theirs)).toMatchObject({ version: 1, week: HOURS.week });
    expect(await find(theirs, other)).toBeUndefined();
    const claimed = await persistence.unitOfWork.run(other, async () => ({
      ok: true as const,
      value: await store.claim(other, theirs, { expectedVersion: 1, by, at: AT }),
    }));
    expect(claimed).toEqual({ ok: true, value: false });
  });

  it.each([
    ['store_hours_periods', 'start_day, start_minute, length_minutes', '8, 0, 60', 'start_day'],
    [
      'store_hours_periods',
      'start_day, start_minute, length_minutes',
      '1, 1440, 60',
      'start_minute',
    ],
    ['store_hours_periods', 'start_day, start_minute, length_minutes', '1, 0, 0', 'length_minutes'],
    [
      'store_hours_periods',
      'start_day, start_minute, length_minutes',
      '1, 0, 1441',
      'length_minutes',
    ],
    ['store_special_days', 'local_date, closed, label', "'2027-04-01', true, ''", 'label'],
    [
      'store_special_day_periods',
      'local_date, start_minute, length_minutes',
      "'2027-03-20', -1, 60",
      'start_minute',
    ],
  ])('refuses a wrong row in %s (%s: %s)', async (table, columns, values, column) => {
    const seller = await insertSeller();
    await save(seller, 0, HOURS);
    await expect(
      sql.query(
        `INSERT INTO sellers.${table} (market_id, tenant_id, seller_id, ${columns})
         VALUES ($1, $2, $3, ${values})`,
        [market.marketId, market.tenantId, seller],
      ),
    ).rejects.toMatchObject({ constraint: `${table}_${column}_check` });
  });
});
