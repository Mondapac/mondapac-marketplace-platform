import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { StoreHours } from '../../src/modules/sellers/domain/store-hours';
import type { SpecialDay } from '../../src/modules/sellers/domain/store-schedule';
import {
  NO_STORE_HOURS,
  type NewStoreStatus,
} from '../../src/modules/sellers/application/ports/store-hours.repository';
import type { PrismaService } from '../../src/platform/persistence/prisma.service';
import {
  MAX_STORE_BREAKS,
  PrismaStoreHoursRepository,
} from '../../src/modules/sellers/infrastructure/prisma-store-hours.repository';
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
      'store_status_periods',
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
    from = FROM,
  ): Promise<boolean> {
    const result = await persistence.unitOfWork.run<null, { readonly code: string }>(
      market,
      async () => {
        const claimed = await store.claim(market, sellerId, { expectedVersion, by, at: AT });
        if (!claimed) return { ok: false as const, error: { code: 'stale' as const } };
        await store.replace(market, sellerId, hours, from);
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
    const found = result.ok ? result.value.get(sellerId) : undefined;
    if (found === 'unreadable') throw new Error('the stored hours do not agree');
    return found;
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
      shortStatus: null,
      closedDays: null,
    });
    expect(found!.specialDays.map((day) => ({ ...day, date: day.date.toString() }))).toEqual(
      HOURS.specialDays.map((day) => ({ ...day, date: day.date.toString() })),
    );
    expect(await save(seller, 0, MARKET_ONLY)).toBe(false);
    expect(await save(seller, 1, MARKET_ONLY)).toBe(true);
    expect(await find(seller)).toEqual({ ...NO_STORE_HOURS, version: 2, hoursVersion: 2 });
  });

  it('never reads an open special day as closed when a save commits in the middle of a read', async () => {
    const seller = await insertSeller();
    await save(seller, 0, HOURS);
    // The first read finds the days without their periods, as a save in between leaves them.
    let reads = 0;
    const findMany = async (args: object) => {
      reads += 1;
      const rows: { specialDays: object[] }[] = await persistence.service
        .tx(market)
        .sellersStoreHours.findMany<{ select: { specialDays: true } }>(args);
      return reads > 1
        ? rows
        : rows.map((row) => ({
            ...row,
            specialDays: row.specialDays.map((day) => ({ ...day, periods: [] })),
          }));
    };
    const service = { tx: () => ({ sellersStoreHours: { findMany } }) };
    const torn = new PrismaStoreHoursRepository(service as unknown as PrismaService);
    const result = await persistence.unitOfWork.run(market, async () => ({
      ok: true as const,
      value: (await torn.findMany(market, [seller], FROM)).get(seller),
    }));
    expect(reads).toBe(2);
    expect(result).toMatchObject({ value: { specialDays: HOURS.specialDays } });
  });

  it('answers unreadable for a store whose open special day has no periods, and only for it', async () => {
    const seller = await insertSeller();
    const other = await insertSeller();
    await save(other, 0, HOURS);
    await save(seller, 0, MARKET_ONLY);
    await sql.query(
      `INSERT INTO sellers.store_special_days (market_id, tenant_id, seller_id, local_date, closed)
       VALUES ($1, $2, $3, '2027-03-20', false)`,
      [market.marketId, market.tenantId, seller],
    );
    const found = await persistence.unitOfWork.run(market, async () => ({
      ok: true as const,
      value: await store.findMany(market, [seller, other], FROM),
    }));
    if (!found.ok) throw new Error('not read');
    expect(found.value.get(seller)).toBe('unreadable');
    expect(found.value.get(other)).toMatchObject({ specialDays: HOURS.specialDays });
  });

  it('leaves out the special days before the date asked for', async () => {
    const seller = await insertSeller();
    await save(seller, 0, HOURS);
    const later = await find(seller, market, Temporal.PlainDate.from('2027-03-21'));
    expect(later!.specialDays.map(({ date }) => date.toString())).toEqual(['2027-03-21']);
  });

  it('keeps the special days before the date of a save, and replaces the others', async () => {
    const seller = await insertSeller();
    const on = (date: string, periods: SpecialDay['periods'] = []): SpecialDay => ({
      date: Temporal.PlainDate.from(date),
      label: null,
      periods,
    });
    const day = (n: number) => FROM.add({ days: n }).toString();
    const evening = [{ startMinute: 1200, lengthMinutes: 60 }];
    const days = (...specialDays: SpecialDay[]) => ({ week: null, specialDays });
    expect(
      await save(seller, 0, days(on(day(1)), on(day(2), evening), on(day(3)), on(day(5)))),
    ).toBe(true);
    expect(
      await save(
        seller,
        1,
        days(on(day(3), evening), on(day(6))),
        false,
        Temporal.PlainDate.from(day(3)),
      ),
    ).toBe(true);
    const found = await find(seller);
    expect(found!.specialDays.map(({ date, periods }) => [date.toString(), periods])).toEqual([
      [day(1), []],
      [day(2), evening],
      [day(3), evening],
      [day(6), []],
    ]);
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

  describe('the status', () => {
    const until = AT.add({ minutes: 30 });
    const paused = (): NewStoreStatus => ({
      id: uuid7() as Id<'StoreStatusPeriod'>,
      kind: 'paused',
      startsAt: AT,
      until,
      reason: 'equipment',
    });
    const closed = (): NewStoreStatus => ({
      id: uuid7() as Id<'StoreStatusPeriod'>,
      kind: 'closed',
      firstDate: Temporal.PlainDate.from('2027-02-01'),
      lastDate: Temporal.PlainDate.from('2027-02-03'),
      startsAt: null,
      message: 'Back soon',
    });
    /** One change in a unit of its own: the lock, the end of `replaced`, the new row. */
    const set = (
      sellerId: Id<'Seller'>,
      status: NewStoreStatus,
      replaced?: Id<'StoreStatusPeriod'>,
    ) =>
      persistence.unitOfWork.run(market, async () => {
        await store.claimStatus(market, sellerId, { by, at: AT });
        if (replaced !== undefined) {
          await store.endStatus(market, sellerId, replaced, { by, at: AT });
        }
        await store.addStatus(market, sellerId, status, { by, at: AT });
        return { ok: true as const, value: null };
      });

    it('keeps a pause and a closing beside each other, and raises only the version', async () => {
      const seller = await insertSeller();
      const [short, days] = [paused(), closed()];
      await set(seller, short);
      await set(seller, days);
      const found = await find(seller);
      expect(found).toMatchObject({
        version: 2,
        hoursVersion: 0,
        shortStatus: { id: short.id, kind: 'paused', reason: 'equipment' },
        closedDays: { id: days.id, startsAt: null, message: 'Back soon' },
      });
      expect(found!.shortStatus!.until).toEqual(until);
      expect([
        found!.closedDays!.firstDate.toString(),
        found!.closedDays!.lastDate.toString(),
      ]).toEqual(['2027-02-01', '2027-02-03']);
    });

    it('reads the open rows of many stores at once, never an ended one or another Market', async () => {
      const [both, ended, none] = [
        await insertSeller(),
        await insertSeller(),
        await insertSeller(),
      ];
      const [short, days, old] = [paused(), closed(), paused()];
      const replaced = paused();
      await set(both, replaced);
      await set(both, short, replaced.id);
      await set(both, days);
      await set(ended, old);
      const read = async (target: typeof market) => {
        const found = await persistence.unitOfWork.run(
          target,
          async () => {
            const asked = [both, ended, none];
            return { ok: true as const, value: await store.openStatuses(target, asked) };
          },
          { readOnly: true },
        );
        if (!found.ok) throw new Error('not read');
        return found.value;
      };
      expect([...(await read(market)).keys()].sort()).toEqual([both, ended].sort());
      await persistence.unitOfWork.run(market, async () => ({
        ok: true as const,
        value: await store.endStatus(market, ended, old.id, { by, at: AT }),
      }));
      const { shortStatus, closedDays } = (await find(both))!;
      expect(await read(market)).toEqual(new Map([[both, { shortStatus, closedDays }]]));
      expect(await read(other)).toEqual(new Map());
    });

    it('keeps the replaced row as history and holds one open row of a kind', async () => {
      const seller = await insertSeller();
      const [first, second] = [paused(), paused()];
      await set(seller, first);
      await expect(set(seller, second)).rejects.toThrow();
      expect((await find(seller))!.shortStatus!.id).toBe(first.id);
      await set(seller, second, first.id);
      expect((await find(seller))!.shortStatus!.id).toBe(second.id);
      const { rows } = await sql.query<{ id: string }>(
        `SELECT id FROM sellers.store_status_periods WHERE seller_id = $1 AND ended_at IS NOT NULL`,
        [seller],
      );
      expect(rows).toEqual([{ id: first.id }]);
    });

    it('lets two members pause at once: the second waits, then replaces the first', async () => {
      const seller = await insertSeller();
      const pauseNow = () =>
        persistence.unitOfWork.run(market, async () => {
          await store.claimStatus(market, seller, { by, at: AT });
          // Read under the row lock, as the use case does.
          const found = (await store.findMany(market, [seller], FROM)).get(seller);
          if (found === undefined || found === 'unreadable') throw new Error('not read');
          const { shortStatus } = found;
          if (shortStatus !== null) {
            await store.endStatus(market, seller, shortStatus.id, { by, at: AT });
          }
          await store.addStatus(market, seller, paused(), { by, at: AT });
          return { ok: true as const, value: null };
        });
      await Promise.all([pauseNow(), pauseNow(), pauseNow()]);
      const { rows } = await sql.query<{ open: number; all: number }>(
        `SELECT count(*) FILTER (WHERE ended_at IS NULL)::int AS open, count(*)::int AS all
           FROM sellers.store_status_periods WHERE seller_id = $1`,
        [seller],
      );
      expect(rows).toEqual([{ open: 1, all: 3 }]);
    });

    it('reads the pauses that ran after an instant, newest first, of this store alone', async () => {
      const [mine, theirs] = [await insertSeller(), await insertSeller()];
      const at = (hours: number) => AT.add({ hours });
      /** A pause made at `start` for `length` hours, ended by hand at `ended`. */
      const pause = (seller: Id<'Seller'>, start: number, length: number, ended?: number) =>
        persistence.unitOfWork.run(market, async () => {
          await store.claimStatus(market, seller, { by, at: at(start) });
          const row = { ...paused(), startsAt: at(start), until: at(start + length) };
          await store.addStatus(market, seller, row, { by, at: at(start) });
          // One that ran out by itself is closed later, at its own end.
          await store.endStatus(market, seller, row.id, { by, at: at(ended ?? start + length) });
          return { ok: true as const, value: null };
        });
      await pause(mine, 0, 10); // Over before the window.
      await pause(mine, 20, 100, 30); // Ended by hand before the window.
      await pause(mine, 31, 168); // The longest one, still running into the window.
      await pause(mine, 199, 2);
      await pause(theirs, 199, 2);
      const read = async (target: typeof market, limit = 10) => {
        const result = await persistence.unitOfWork.run(target, async () => ({
          ok: true as const,
          value: await store.pausesSince(target, mine, at(198), limit),
        }));
        return result.ok ? result.value.map(({ startsAt }) => startsAt.toString()) : null;
      };
      expect(await read(market)).toEqual([at(199).toString(), at(31).toString()]);
      expect(await read(market, 1)).toEqual([at(199).toString()]);
      expect(await read(other)).toEqual([]);
    });

    it('reads the breaks of many stores since an instant, ended ones too, and knows a store with too many', async () => {
      const [mine, theirs, wild, none] = [
        await insertSeller(),
        await insertSeller(),
        await insertSeller(),
        await insertSeller(),
      ];
      const at = (hours: number) => AT.add({ hours });
      const add = (
        seller: Id<'Seller'>,
        status: NewStoreStatus,
        endedAt: Temporal.Instant | null,
      ) =>
        persistence.unitOfWork.run(market, async () => {
          // A pause starts when it is made.
          const made = { by, at: status.kind === 'paused' ? status.startsAt : AT };
          await store.claimStatus(market, seller, made);
          await store.addStatus(market, seller, status, made);
          if (endedAt !== null) {
            await store.endStatus(market, seller, status.id, { by, at: endedAt });
          }
          return { ok: true as const, value: null };
        });
      const pause = (from: number, to: number) => ({
        ...(paused() as Extract<NewStoreStatus, { kind: 'paused' }>),
        startsAt: at(from),
        until: at(to),
      });
      const today = (hours: number) => at(hours).toZonedDateTimeISO('UTC').toPlainDate();
      const closing = (first: number, last: number) => ({
        ...(closed() as Extract<NewStoreStatus, { kind: 'closed' }>),
        firstDate: today(first),
        lastDate: today(last),
      });
      await add(mine, pause(0, 90), at(200)); // Ran out before the window.
      await add(mine, pause(20, 200), at(90)); // Ended by hand before it.
      await add(mine, pause(-67, 101), at(101)); // The longest one, made 167 hours before it.
      await add(mine, pause(80, 120), at(110));
      await add(mine, closing(0, 24), null).then(() =>
        sql.query(
          `UPDATE sellers.store_status_periods SET ended_at = $2
            WHERE seller_id = $1 AND kind = 'closed'`,
          [mine, new Date(at(300).epochMilliseconds)],
        ),
      ); // Its dates are over.
      await add(mine, closing(96, 480), null);
      await add(
        mine,
        {
          id: uuid7() as Id<'StoreStatusPeriod'>,
          kind: 'busy',
          startsAt: at(120),
          until: at(130),
          extraMinutes: 10,
        },
        null,
      );
      const special = (hours: number, periods: SpecialDay['periods'] = []) => ({
        date: today(hours),
        label: null,
        periods,
      });
      await save(theirs, 0, {
        week: null,
        specialDays: [
          special(24),
          special(120),
          special(144, [{ startMinute: 600, lengthMinutes: 60 }]),
        ],
      });
      await sql.query(
        `INSERT INTO sellers.store_hours (market_id, tenant_id, seller_id, version, hours_version,
           updated_at, updated_by_account_id)
         VALUES ($1, $2, $3, 0, 0, now(), $4)`,
        [market.marketId, market.tenantId, wild, by],
      );
      const fill = (count: number) =>
        sql.query(
          `INSERT INTO sellers.store_status_periods (id, market_id, tenant_id, seller_id, kind,
             starts_at, until, reason, created_at, created_by_account_id, ended_at)
           SELECT gen_random_uuid(), $1, $2, $3, 'paused', $4::timestamptz + n * interval '1 min',
             $4::timestamptz + (n + 1) * interval '1 min', 'other', $4::timestamptz, $5,
             $4::timestamptz + (n + 1) * interval '1 min'
           FROM generate_series(1, $6::int) n`,
          [market.marketId, market.tenantId, wild, new Date(at(101).epochMilliseconds), by, count],
        );
      await fill(MAX_STORE_BREAKS);
      const read = async (target = market) => {
        const result = await persistence.unitOfWork.run(
          target,
          async () => ({
            ok: true as const,
            value: await store.breaksSince(target, [mine, theirs, wild, none], at(100)),
          }),
          { readOnly: true },
        );
        if (!result.ok) throw new Error('not read');
        return result.value;
      };
      const found = await read();
      expect(found.get(mine)).toEqual({
        pauses: expect.arrayContaining([
          { startsAt: at(-67), until: at(101), endedAt: at(101) },
          { startsAt: at(80), until: at(120), endedAt: at(110) },
        ]) as unknown,
        closings: [{ firstDate: today(96), lastDate: today(480), startsAt: null, endedAt: null }],
        closedDates: [],
      });
      expect(found.get(mine)).toMatchObject({ pauses: { length: 2 } });
      expect(found.get(theirs)).toEqual({ pauses: [], closings: [], closedDates: [today(120)] });
      expect(found.get(wild)).toMatchObject({ pauses: { length: MAX_STORE_BREAKS } });
      expect(found.has(none)).toBe(false);
      await fill(1);
      const again = await read();
      expect(again.get(wild)).toBe('too-many');
      expect(again.get(mine)).toEqual(found.get(mine));
      expect((await read(other)).size).toBe(0);
    });

    it("never ends another store's status, or the same one from another Market, or twice", async () => {
      const [mine, theirs] = [await insertSeller(), await insertSeller()];
      const theirPause = paused();
      await set(theirs, theirPause);
      const end = async (target: typeof market, sellerId: Id<'Seller'>) => {
        const result = await persistence.unitOfWork.run(target, async () => ({
          ok: true as const,
          value: await store.endStatus(target, sellerId, theirPause.id, { by, at: AT }),
        }));
        return result.ok && result.value;
      };
      expect(await end(market, mine)).toBe(false);
      expect(await end(other, theirs)).toBe(false);
      expect(await end(market, theirs)).toBe(true);
      expect(await end(market, theirs)).toBe(false);
    });

    it.each([
      ['a pause without a reason', "'paused', now(), now() + interval '1 hour', NULL, NULL, NULL"],
      [
        'a busy time without its minutes',
        "'busy', now(), now() + interval '1 h', NULL, NULL, NULL",
      ],
      ['a pause that ends before it starts', "'paused', now(), now(), 'other', NULL, NULL"],
      ['a closing without a last date', "'closed', NULL, NULL, NULL, '2027-02-01', NULL"],
      ['a closing that ends first', "'closed', NULL, NULL, NULL, '2027-02-02', '2027-02-01'"],
      ['an unknown kind', "'holiday', NULL, NULL, NULL, '2027-02-01', '2027-02-02'"],
    ])('refuses %s', async (_name, values) => {
      const seller = await insertSeller();
      await save(seller, 0, MARKET_ONLY);
      await expect(
        sql.query(
          `INSERT INTO sellers.store_status_periods
             (id, market_id, tenant_id, seller_id, created_at, created_by_account_id,
              kind, starts_at, until, reason, first_date, last_date)
           VALUES ($1, $2, $3, $4, now(), $5, ${values})`,
          [uuid7(), market.marketId, market.tenantId, seller, by],
        ),
      ).rejects.toMatchObject({ constraint: 'store_status_periods_kind_check' });
    });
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
