import { Temporal, ok } from '@mondapac/shared-kernel';
import type { Clock, MarketContext } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { SeededServiceArea } from '../../src/platform/market-config/service-area-store';
import { PrismaServiceAreaSetLock } from '../../src/modules/sellers/infrastructure/prisma-service-area-set-lock';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { PrismaServiceAreaStore } from '../../src/platform/persistence/service-areas/prisma-service-area-store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  gate,
  marketOf,
  otherMarketOf,
  randomUUID,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The ServiceArea store of ADR-0060 (phase 1) on PostgreSQL, for both Market fixtures, as the
// application role: the seed insert and the reads, the Market scope, the CHECKs, the no-overlap
// exclusion, the triggers and grants, and the Market's area-set lock.

const CHECK = '23514';
const EXCLUSION = '23P01';
const UNIQUE = '23505';
const DENIED = '42501';
const RESTRICT = '23001';
const AT = Temporal.Instant.from('2026-12-19T02:00:00Z');
const clock: Clock = { now: () => AT };
const ids = new UuidV7IdGenerator(clock);

const SOURCE = { name: 'Test postal areas', licence: 'CC BY 4.0', attribution: 'Test data' };
const SQUARE = {
  type: 'MultiPolygon' as const,
  coordinates: [
    [
      [
        [153, -27.5],
        [153.1, -27.5],
        [153.1, -27.4],
        [153, -27.5],
      ],
    ],
  ] as [number, number][][][],
};

describe.each(TEST_MARKETS)('service area store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let second: Persistence;
  let sql: Client;
  let store: PrismaServiceAreaStore;

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: testDatabaseUrl() });
    second = createPersistence({ databaseUrl: testDatabaseUrl() });
    store = new PrismaServiceAreaStore(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await db.close();
    await second.close();
  });

  // A fresh code and a fresh four-digit block per test, so tests never share postcodes.
  let block = code === 'AU' ? 1000 : 5000;
  const area = (): string => `t-${randomUUID().slice(0, 8)}`;
  const nextBlock = (): number => (block += 10);

  const seeded = (
    areaCode: string,
    postcodes: readonly string[],
    withOutline = true,
  ): SeededServiceArea => ({
    area: {
      code: areaCode,
      names: { en: 'Test area', fa: 'ناحیه' },
      region: 'QLD',
      sellerOnboardingEnabled: true,
      deliveryEnabled: false,
      postcodes,
    },
    outline: withOutline ? { code: areaCode, boundary: SQUARE, postcodes, source: SOURCE } : null,
  });

  const inUnit = async <T>(m: MarketContext, work: () => Promise<T>): Promise<T> => {
    const done = await db.unitOfWork.run(m, async () => ok(await work()));
    if (!done.ok) throw new Error('unreachable');
    return done.value;
  };
  const errorCode = (work: Promise<unknown>) =>
    work.then(
      () => 'allowed',
      (error: { code?: string }) => error.code ?? 'no-code',
    );
  const insertEntry = (
    areaCode: string,
    entry: { length?: number; low?: number; high?: number; exact?: string },
    marketId: string = market.marketId,
  ) =>
    sql.query(
      `INSERT INTO platform.service_area_postcodes
         (market_id, tenant_id, id, area_code, position, length, low, high, exact)
       VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $8)`,
      [
        marketId,
        market.tenantId,
        ids.next(),
        areaCode,
        entry.length ?? null,
        entry.low ?? null,
        entry.high ?? null,
        entry.exact ?? null,
      ],
    );

  it('inserts a seeded area with its entries, outline and history, and reads it back', async () => {
    const a = area();
    const b = nextBlock();
    const postcodes = [`${b}-${b + 3}`, `${b + 5}`, `${b + 2}-${b + 4}`];
    expect(
      await inUnit(market, () => store.insertSeeded(market, seeded(a, postcodes), { ids, clock })),
    ).toBe(true);
    const listed = await inUnit(market, () => store.listAreas(market));
    // Overlapping ranges inside one area are stored merged; the merged one takes the later place.
    expect(listed.find((row) => row.code === a)).toEqual({
      code: a,
      names: { en: 'Test area', fa: 'ناحیه' },
      region: 'QLD',
      sellerOnboardingEnabled: true,
      deliveryEnabled: false,
      version: 1,
      archived: false,
      postcodes: [`${b + 5}`, `${b}-${b + 4}`],
      fleets: [],
    });
    const history = await sql.query(
      `SELECT change, version, before, after, changed_by_account_id
         FROM platform.service_area_history WHERE market_id = $1 AND area_code = $2`,
      [market.marketId, a],
    );
    expect(history.rows).toEqual([
      {
        change: 'seeded',
        version: 1,
        before: null,
        after: {
          names: { en: 'Test area', fa: 'ناحیه' },
          region: 'QLD',
          sellerOnboardingEnabled: true,
          deliveryEnabled: false,
          postcodes: [`${b + 5}`, `${b}-${b + 4}`],
          outline: true,
        },
        changed_by_account_id: null,
      },
    ]);
    const outline = await sql.query(
      `SELECT boundary, postcodes, source FROM platform.service_area_outlines
        WHERE market_id = $1 AND area_code = $2`,
      [market.marketId, a],
    );
    expect(outline.rows).toEqual([{ boundary: SQUARE, postcodes, source: SOURCE }]);
  });

  it('writes nothing for a code the Market already has', async () => {
    const a = area();
    const b = nextBlock();
    await inUnit(market, () => store.insertSeeded(market, seeded(a, [`${b}`]), { ids, clock }));
    expect(
      await inUnit(market, () =>
        store.insertSeeded(market, seeded(a, [`${b + 1}`]), { ids, clock }),
      ),
    ).toBe(false);
    const listed = await inUnit(market, () => store.listAreas(market));
    expect(listed.find((row) => row.code === a)?.postcodes).toEqual([`${b}`]);
  });

  it('keeps a Market to its own areas, counted and listed', async () => {
    const a = area();
    const before = await inUnit(other, () => store.countAreas(other));
    await inUnit(market, () =>
      store.insertSeeded(market, seeded(a, [`${nextBlock()}`], false), { ids, clock }),
    );
    expect(await inUnit(other, () => store.countAreas(other))).toBe(before);
    expect((await inUnit(other, () => store.listAreas(other))).some((row) => row.code === a)).toBe(
      false,
    );
    expect(await inUnit(market, () => store.countAreas(market))).toBeGreaterThan(0);
  });

  it('refuses a postcode in two areas, but keeps lengths apart', async () => {
    const a = area();
    const b = area();
    const n = nextBlock();
    await inUnit(market, () =>
      store.insertSeeded(market, seeded(a, [`${n}-${n + 5}`, 'AB12']), { ids, clock }),
    );
    await inUnit(market, () =>
      store.insertSeeded(market, seeded(b, [`0${n + 7}`]), { ids, clock }),
    );
    expect(await errorCode(insertEntry(b, { length: 4, low: n + 5, high: n + 6 }))).toBe(EXCLUSION);
    expect(await errorCode(insertEntry(b, { exact: 'AB12' }))).toBe(UNIQUE);
    // "0n" (five digits) is not "n" (four digits).
    expect(await errorCode(insertEntry(b, { length: 5, low: n, high: n }))).toBe('allowed');
    // Another Market may hold the same postcode.
    await inUnit(other, () =>
      store.insertSeeded(other, seeded(a, [`${n}-${n + 5}`]), { ids, clock }),
    );
    // The store's own insert is refused the same way, and nothing of the area is kept.
    const c = area();
    const refused = await inUnit(market, () =>
      store.insertSeeded(market, seeded(c, [`${n + 1}`]), { ids, clock }),
    ).then(
      () => null,
      (error: unknown) => db.service.violatedConstraint(error),
    );
    expect(refused).toBe('service_area_postcodes_no_overlap_excl');
    expect(
      (await inUnit(market, () => store.listAreas(market))).some((row) => row.code === c),
    ).toBe(false);
  });

  it('refuses malformed entries and areas', async () => {
    const a = area();
    await inUnit(market, () =>
      store.insertSeeded(market, seeded(a, [`${nextBlock()}`]), { ids, clock }),
    );
    expect(await errorCode(insertEntry(a, { length: 4, low: 9, high: 3 }))).toBe(CHECK);
    expect(await errorCode(insertEntry(a, { length: 2, low: 1, high: 100 }))).toBe(CHECK);
    expect(await errorCode(insertEntry(a, { length: 0, low: 0, high: 0 }))).toBe(CHECK);
    expect(await errorCode(insertEntry(a, { exact: '1234' }))).toBe(CHECK);
    expect(await errorCode(insertEntry(a, { exact: 'ab12' }))).toBe(CHECK);
    expect(await errorCode(insertEntry(a, { exact: 'AB12', length: 4, low: 1, high: 1 }))).toBe(
      CHECK,
    );
    const insertArea = (areaCode: string, names: string, onboarding = false) =>
      sql.query(
        `INSERT INTO platform.service_areas (market_id, tenant_id, code, names, region,
           seller_onboarding_enabled, delivery_enabled, version, created_at, updated_at,
           archived_at, archived_by_account_id)
         VALUES ($1, $2, $3, $4::jsonb, NULL, $5, false, 1, now(), now(), now(), $6)`,
        [market.marketId, market.tenantId, areaCode, names, onboarding, randomUUID()],
      );
    expect(await errorCode(insertArea('Bad Code', '{"en":"A"}'))).toBe(CHECK);
    expect(await errorCode(insertArea(area(), '{"fa":"A"}'))).toBe(CHECK);
    // An archived area has both switches off.
    expect(await errorCode(insertArea(area(), '{"en":"A"}', true))).toBe(CHECK);
    expect(await errorCode(insertArea(area(), '{"en":"A"}'))).toBe('allowed');
  });

  it('lets the application role update only the granted columns, and history is insert-only', async () => {
    const a = area();
    await inUnit(market, () =>
      store.insertSeeded(market, seeded(a, [`${nextBlock()}`]), { ids, clock }),
    );
    const where = [market.marketId, a];
    // Phase 2 (20261219050000_service_area_switch_grant): the switches, version and who/when.
    expect(
      await errorCode(
        sql.query(
          `UPDATE platform.service_areas SET delivery_enabled = true,
             seller_onboarding_enabled = true, version = version + 1, updated_at = now(),
             updated_by_account_id = $3 WHERE market_id = $1 AND code = $2`,
          [...where, randomUUID()],
        ),
      ),
    ).toBe('allowed');
    // Phase 3 (20261219220000_service_area_edit_grant): names, region, the archive columns, the
    // postcode-entry DELETE and the outline rebuild.
    for (const statement of [
      `UPDATE platform.service_areas SET names = '{"en":"X"}', region = 'X',
         version = version + 1 WHERE market_id = $1 AND code = $2`,
      'DELETE FROM platform.service_area_postcodes WHERE market_id = $1 AND area_code = $2',
      `UPDATE platform.service_area_outlines SET version = 2, built_at = now(),
         postcodes = '["1"]', source = source, boundary = boundary
         WHERE market_id = $1 AND area_code = $2`,
    ]) {
      expect(await errorCode(sql.query(statement, where))).toBe('allowed');
    }
    // The archive columns are granted, but the CHECK still wants who archived and both switches off.
    expect(
      await errorCode(
        sql.query(
          `UPDATE platform.service_areas SET archived_at = now(), version = version + 1
             WHERE market_id = $1 AND code = $2`,
          where,
        ),
      ),
    ).toBe(CHECK);
    for (const statement of [
      'UPDATE platform.service_areas SET code = code WHERE market_id = $1 AND code = $2',
      'UPDATE platform.service_areas SET created_at = now() WHERE market_id = $1 AND code = $2',
      'UPDATE platform.service_areas SET market_id = market_id WHERE market_id = $1 AND code = $2',
      'DELETE FROM platform.service_areas WHERE market_id = $1 AND code = $2',
      'UPDATE platform.service_area_postcodes SET position = 1 WHERE market_id = $1 AND area_code = $2',
      'DELETE FROM platform.service_area_outlines WHERE market_id = $1 AND area_code = $2',
      'UPDATE platform.service_area_outlines SET area_code = area_code WHERE market_id = $1 AND area_code = $2',
      'UPDATE platform.service_area_history SET note = $2 WHERE market_id = $1',
      'DELETE FROM platform.service_area_history WHERE market_id = $1 AND area_code = $2',
    ]) {
      expect(await errorCode(sql.query(statement, where))).toBe(DENIED);
    }
    // One history row per area version.
    const history = (version: number) =>
      sql.query(
        `INSERT INTO platform.service_area_history (market_id, tenant_id, id, area_code, version,
           change, before, after, changed_at, changed_by_account_id)
         VALUES ($1, $2, $3, $4, $5, 'switched', '{}'::jsonb, '{}'::jsonb, now(), $6)`,
        [market.marketId, market.tenantId, randomUUID(), a, version, randomUUID()],
      );
    expect(await errorCode(history(1))).toBe(UNIQUE);
    expect(await errorCode(history(2))).toBe('allowed');
  });

  it('guards the code, the version and the history in the database itself', async () => {
    const a = area();
    await inUnit(market, () =>
      store.insertSeeded(market, seeded(a, [`${nextBlock()}`]), { ids, clock }),
    );
    // As the owner (migration role), so the triggers answer, not the grants.
    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    try {
      const where = [market.marketId, a];
      expect(
        await errorCode(
          owner.query(
            `UPDATE platform.service_areas SET code = code || '-x', version = version + 1
              WHERE market_id = $1 AND code = $2`,
            where,
          ),
        ),
      ).toBe(RESTRICT);
      expect(
        await errorCode(
          owner.query(
            'UPDATE platform.service_areas SET version = 1 WHERE market_id = $1 AND code = $2',
            where,
          ),
        ),
      ).toBe(RESTRICT);
      expect(
        await errorCode(
          owner.query(
            `UPDATE platform.service_areas SET delivery_enabled = true, version = 2
              WHERE market_id = $1 AND code = $2`,
            where,
          ),
        ),
      ).toBe('allowed');
      for (const statement of [
        'DELETE FROM platform.service_areas WHERE market_id = $1 AND code = $2',
        'DELETE FROM platform.service_area_outlines WHERE market_id = $1 AND area_code = $2',
        'UPDATE platform.service_area_postcodes SET position = 1 WHERE market_id = $1 AND area_code = $2',
        'UPDATE platform.service_area_history SET note = $2 WHERE market_id = $1 AND area_code = $2',
        'DELETE FROM platform.service_area_history WHERE market_id = $1 AND area_code = $2',
      ]) {
        expect(await errorCode(owner.query(statement, where))).toBe(RESTRICT);
      }
    } finally {
      await owner.end();
    }
  });

  it('sets one switch on the version seen, with its history row, and reads the history back', async () => {
    const a = area();
    const by = randomUUID();
    await inUnit(market, () =>
      store.insertSeeded(market, seeded(a, [`${nextBlock()}`]), { ids, clock }),
    );
    const change = (on: boolean, expectedVersion: number, which = 'delivery' as const) =>
      inUnit(market, () =>
        store.setSwitch(
          market,
          { code: a, switch: which, on, expectedVersion, by, note: null },
          { ids, clock },
        ),
      );
    expect(await change(true, 1)).toBe(2);
    // Another version, the value already held, another Market: no row matches, nothing written.
    expect(await change(false, 1)).toBeNull();
    expect(await change(true, 2)).toBeNull();
    expect(
      await inUnit(other, () =>
        store.setSwitch(
          other,
          { code: a, switch: 'delivery', on: false, expectedVersion: 2, by, note: null },
          { ids, clock },
        ),
      ),
    ).toBeNull();
    const sellerSide = await inUnit(market, () =>
      store.setSwitch(
        market,
        { code: a, switch: 'sellerOnboarding', on: false, expectedVersion: 2, by, note: null },
        { ids, clock },
      ),
    );
    expect(sellerSide).toBe(3);

    const row = (await inUnit(market, () => store.listAreas(market))).find(
      (entry) => entry.code === a,
    );
    // findArea answers the same row as the list, and null for an unknown code or another Market.
    expect(await inUnit(market, () => store.findArea(market, a))).toEqual(row);
    expect(await inUnit(market, () => store.findArea(market, 'no-such-area'))).toBeNull();
    expect(await inUnit(other, () => store.findArea(other, a))).toBeNull();
    expect(row).toMatchObject({
      deliveryEnabled: true,
      sellerOnboardingEnabled: false,
      version: 3,
    });
    const stamped = await sql.query<{ updated_by_account_id: string }>(
      'SELECT updated_by_account_id FROM platform.service_areas WHERE market_id = $1 AND code = $2',
      [market.marketId, a],
    );
    expect(stamped.rows[0]?.updated_by_account_id).toBe(by);

    const history = await inUnit(market, () => store.listHistory(market, { code: a, limit: 50 }));
    expect(
      history.map((entry) => [entry.version, entry.change, entry.before, entry.after]),
    ).toEqual([
      [
        3,
        'switched',
        { switch: 'sellerOnboarding', on: true },
        { switch: 'sellerOnboarding', on: false },
      ],
      [2, 'switched', { switch: 'delivery', on: false }, { switch: 'delivery', on: true }],
      [1, 'seeded', null, expect.objectContaining({ outline: true }) as unknown],
    ]);
    expect(history[0]).toMatchObject({ changedBy: by, changedAt: AT, note: null });
    expect(history[2]?.changedBy).toBeNull();
    expect(
      await inUnit(market, () => store.listHistory(market, { code: a, limit: 1 })),
    ).toHaveLength(1);
    expect(
      (await inUnit(other, () => store.listHistory(other, { code: null, limit: 50 }))).some(
        (entry) => entry.code === a,
      ),
    ).toBe(false);
  });

  it('never switches an archived area', async () => {
    const a = area();
    await inUnit(market, () =>
      store.insertSeeded(market, seeded(a, [`${nextBlock()}`]), { ids, clock }),
    );
    const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    try {
      await owner.query(
        `UPDATE platform.service_areas SET archived_at = now(), archived_by_account_id = $3,
           seller_onboarding_enabled = false, version = 2 WHERE market_id = $1 AND code = $2`,
        [market.marketId, a, randomUUID()],
      );
    } finally {
      await owner.end();
    }
    expect(
      await inUnit(market, () =>
        store.setSwitch(
          market,
          {
            code: a,
            switch: 'delivery',
            on: true,
            expectedVersion: 2,
            by: randomUUID(),
            note: null,
          },
          { ids, clock },
        ),
      ),
    ).toBeNull();
  });

  it('adds an area as an admin with both switches off, its entries, outline and created row', async () => {
    const a = area();
    const b = nextBlock();
    const by = randomUUID();
    const created = await inUnit(market, () =>
      store.insertCreated(
        market,
        {
          code: a,
          names: { en: 'New area' },
          region: 'QLD',
          postcodes: [`${b}-${b + 3}`, `${b + 5}`],
          outline: { boundary: SQUARE, source: SOURCE, postcodes: [`${b}-${b + 3}`, `${b + 5}`] },
          fleets: [],
          by,
          note: 'Opening',
        },
        { ids, clock },
      ),
    );
    expect(created).toBe(true);
    expect(await inUnit(market, () => store.findArea(market, a))).toEqual({
      code: a,
      names: { en: 'New area' },
      region: 'QLD',
      sellerOnboardingEnabled: false,
      deliveryEnabled: false,
      version: 1,
      archived: false,
      postcodes: [`${b}-${b + 3}`, `${b + 5}`],
      fleets: [],
    });
    expect(await inUnit(market, () => store.listOutlines(market, [a]))).toEqual([
      { code: a, boundary: SQUARE, source: SOURCE, postcodes: [`${b}-${b + 3}`, `${b + 5}`] },
    ]);
    const rows = await sql.query(
      `SELECT change, version, before, changed_by_account_id, note
         FROM platform.service_area_history WHERE market_id = $1 AND area_code = $2`,
      [market.marketId, a],
    );
    expect(rows.rows).toEqual([
      { change: 'created', version: 1, before: null, changed_by_account_id: by, note: 'Opening' },
    ]);
    // The same code again, archived or not, writes nothing.
    expect(
      await inUnit(market, () =>
        store.insertCreated(
          market,
          {
            code: a,
            names: { en: 'X' },
            region: null,
            postcodes: ['1'],
            outline: null,
            fleets: [],
            by,
            note: null,
          },
          { ids, clock },
        ),
      ),
    ).toBe(false);
  });

  it('edits names, region and postcodes on the version seen, rebuilding the outline', async () => {
    const a = area();
    const b = nextBlock();
    await inUnit(market, () =>
      store.insertSeeded(market, seeded(a, [`${b}-${b + 3}`]), { ids, clock }),
    );
    const by = randomUUID();
    const edit = (expectedVersion: number, postcodes: string[]) =>
      inUnit(market, () =>
        store.updateArea(
          market,
          {
            code: a,
            expectedVersion,
            names: { en: 'Renamed', fa: 'ناحیه' },
            region: null,
            postcodes,
            outline: { boundary: SQUARE, source: SOURCE, postcodes },
            fleets: [],
            change: 'postcodes',
            before: { postcodes: [`${b}-${b + 3}`] },
            after: { postcodes, outline: true },
            by,
            note: null,
          },
          { ids, clock },
        ),
      );
    expect(await edit(1, [`${b}-${b + 1}`, `${b + 6}`])).toBe(2);
    expect(await edit(1, [`${b}`])).toBeNull();
    expect(await inUnit(market, () => store.findArea(market, a))).toEqual(
      expect.objectContaining({
        names: { en: 'Renamed', fa: 'ناحیه' },
        region: null,
        version: 2,
        postcodes: [`${b}-${b + 1}`, `${b + 6}`],
      }),
    );
    const outline = await sql.query(
      `SELECT version, postcodes FROM platform.service_area_outlines
        WHERE market_id = $1 AND area_code = $2`,
      [market.marketId, a],
    );
    expect(outline.rows).toEqual([{ version: 2, postcodes: [`${b}-${b + 1}`, `${b + 6}`] }]);
    // A freed postcode may now go to another area; one still held may not (exclusion).
    const c = area();
    expect(
      await inUnit(market, () =>
        store.insertCreated(
          market,
          {
            code: c,
            names: { en: 'C' },
            region: null,
            postcodes: [`${b + 3}`],
            outline: null,
            fleets: [],
            by,
            note: null,
          },
          { ids, clock },
        ),
      ),
    ).toBe(true);
    expect(
      await errorCode(
        inUnit(market, () =>
          store.insertCreated(
            market,
            {
              code: area(),
              names: { en: 'D' },
              region: null,
              postcodes: [`${b + 6}`],
              outline: null,
              fleets: [],
              by,
              note: null,
            },
            { ids, clock },
          ),
        ),
      ),
    ).not.toBe('allowed');
  });

  it('archives an area: switches off, postcodes freed, code kept, history with the before', async () => {
    const a = area();
    const b = nextBlock();
    await inUnit(market, () => store.insertSeeded(market, seeded(a, [`${b}`]), { ids, clock }));
    const by = randomUUID();
    const archive = (expectedVersion: number) =>
      inUnit(market, () =>
        store.archiveArea(market, { code: a, expectedVersion, by, note: 'Merged' }, { ids, clock }),
      );
    expect(await archive(2)).toBeNull();
    expect(await archive(1)).toBe(2);
    expect(await archive(2)).toBeNull();
    expect(await inUnit(market, () => store.findArea(market, a))).toEqual(
      expect.objectContaining({
        archived: true,
        sellerOnboardingEnabled: false,
        deliveryEnabled: false,
        postcodes: [],
        version: 2,
      }),
    );
    const rows = await sql.query(
      `SELECT change, before, after FROM platform.service_area_history
        WHERE market_id = $1 AND area_code = $2 ORDER BY version`,
      [market.marketId, a],
    );
    expect(rows.rows[1]).toEqual({
      change: 'archived',
      before: {
        sellerOnboardingEnabled: true,
        deliveryEnabled: false,
        postcodes: [`${b}`],
        fleets: [],
      },
      after: { archived: true, postcodes: [], fleets: [] },
    });
    // The archived area is never edited again, and its freed postcode is free.
    expect(
      await inUnit(market, () =>
        store.updateArea(
          market,
          {
            code: a,
            expectedVersion: 2,
            names: { en: 'X' },
            region: null,
            postcodes: [`${b}`],
            outline: null,
            fleets: [],
            change: 'names',
            before: {},
            after: {},
            by,
            note: null,
          },
          { ids, clock },
        ),
      ),
    ).toBeNull();
    expect(
      await inUnit(market, () =>
        store.insertCreated(
          market,
          {
            code: area(),
            names: { en: 'E' },
            region: null,
            postcodes: [`${b}`],
            outline: null,
            fleets: [],
            by,
            note: null,
          },
          { ids, clock },
        ),
      ),
    ).toBe(true);
  });

  it('keeps the fleets of an area: created, replaced by an edit, freed by an archive (phase 5)', async () => {
    const a = area();
    const b = nextBlock();
    const by = randomUUID();
    const fleetRows = async () =>
      (
        await sql.query<{ fleet_code: string; created_by_account_id: string | null }>(
          `SELECT fleet_code, created_by_account_id FROM platform.service_area_fleets
            WHERE market_id = $1 AND area_code = $2 ORDER BY fleet_code`,
          [market.marketId, a],
        )
      ).rows;
    expect(
      await inUnit(market, () =>
        store.insertCreated(
          market,
          {
            code: a,
            names: { en: 'Fleet area' },
            region: null,
            postcodes: [`${b}`],
            outline: null,
            fleets: ['uber_direct', 'mondapac_drive'],
            by,
            note: null,
          },
          { ids, clock },
        ),
      ),
    ).toBe(true);
    expect((await inUnit(market, () => store.findArea(market, a)))?.fleets).toEqual([
      'mondapac_drive',
      'uber_direct',
    ]);
    expect(await fleetRows()).toEqual([
      { fleet_code: 'mondapac_drive', created_by_account_id: by },
      { fleet_code: 'uber_direct', created_by_account_id: by },
    ]);
    // An edit that names the fleets replaces them, with a `fleets` history row.
    const version = await inUnit(market, () =>
      store.updateArea(
        market,
        {
          code: a,
          expectedVersion: 1,
          names: { en: 'Fleet area' },
          region: null,
          postcodes: [`${b}`],
          outline: null,
          fleets: ['zoom2u'],
          change: 'fleets',
          before: { fleets: ['mondapac_drive', 'uber_direct'] },
          after: { fleets: ['zoom2u'] },
          by,
          note: null,
        },
        { ids, clock },
      ),
    );
    expect(version).toBe(2);
    expect((await fleetRows()).map((row) => row.fleet_code)).toEqual(['zoom2u']);
    // An edit that does not name them keeps them.
    await inUnit(market, () =>
      store.updateArea(
        market,
        {
          code: a,
          expectedVersion: 2,
          names: { en: 'Renamed' },
          region: null,
          postcodes: [`${b}`],
          outline: null,
          fleets: [],
          change: 'names',
          before: { name: 'Fleet area' },
          after: { name: 'Renamed' },
          by,
          note: null,
        },
        { ids, clock },
      ),
    );
    expect((await fleetRows()).map((row) => row.fleet_code)).toEqual(['zoom2u']);
    const kinds = await sql.query<{ change: string }>(
      `SELECT change FROM platform.service_area_history
        WHERE market_id = $1 AND area_code = $2 ORDER BY version`,
      [market.marketId, a],
    );
    expect(kinds.rows.map((row) => row.change)).toEqual(['created', 'fleets', 'names']);
    // The archive frees them, and the history keeps the list before.
    expect(
      await inUnit(market, () =>
        store.archiveArea(market, { code: a, expectedVersion: 3, by, note: null }, { ids, clock }),
      ),
    ).toBe(4);
    expect(await fleetRows()).toEqual([]);
    // Another Market sees none of it.
    expect(await inUnit(other, () => store.findArea(other, a))).toBeNull();
  });

  it('seeds the fleets once per Market, for the open areas it holds (phase 5)', async () => {
    // A Market of its own, so the once-per-Market row of other tests never meets this one.
    const own = testMarketContext(code, `t-${randomUUID().slice(0, 8)}`);
    const a = area();
    const gone = area();
    const b = nextBlock();
    await inUnit(own, () => store.insertSeeded(own, seeded(a, [`${b}`]), { ids, clock }));
    await inUnit(own, () => store.insertSeeded(own, seeded(gone, [`${b + 1}`]), { ids, clock }));
    await inUnit(own, () =>
      store.archiveArea(
        own,
        { code: gone, expectedVersion: 1, by: randomUUID(), note: null },
        { ids, clock },
      ),
    );
    const fleets = new Map([
      [a, ['mondapac_drive', 'uber_direct']],
      [gone, ['mondapac_drive']],
      ['not-held', ['mondapac_drive']],
    ]);
    expect(await inUnit(own, () => store.listFleets(own))).toBeNull();
    expect(await inUnit(own, () => store.seedFleets(own, fleets, { clock }))).toBe(true);
    // Read from the fleet rows alone: open areas only.
    expect(await inUnit(own, () => store.listFleets(own))).toEqual(
      new Map([[a, ['mondapac_drive', 'uber_direct']]]),
    );
    const listed = await inUnit(own, () => store.listAreas(own));
    expect(listed.map((row) => [row.code, row.fleets]).sort()).toEqual(
      [
        [a, ['mondapac_drive', 'uber_direct']],
        [gone, []],
      ].sort(),
    );
    // Never again, even with other lists.
    expect(
      await inUnit(own, () => store.seedFleets(own, new Map([[a, ['zoom2u']]]), { clock })),
    ).toBe(false);
    expect((await inUnit(own, () => store.findArea(own, a)))?.fleets).toEqual([
      'mondapac_drive',
      'uber_direct',
    ]);
  });

  it('refuses a malformed fleet code, an update and a delete of the seed row (phase 5)', async () => {
    const a = area();
    await inUnit(market, () =>
      store.insertSeeded(market, seeded(a, [`${nextBlock()}`]), { ids, clock }),
    );
    expect(
      await errorCode(
        sql.query(
          `INSERT INTO platform.service_area_fleets
             (market_id, tenant_id, area_code, fleet_code, created_at)
           VALUES ($1, $2, $3, 'Uber Direct', now())`,
          [market.marketId, market.tenantId, a],
        ),
      ),
    ).toBe(CHECK);
    await sql.query(
      `INSERT INTO platform.service_area_fleets
         (market_id, tenant_id, area_code, fleet_code, created_at)
       VALUES ($1, $2, $3, 'zoom2u', now())`,
      [market.marketId, market.tenantId, a],
    );
    expect(
      await errorCode(
        sql.query(
          `UPDATE platform.service_area_fleets SET fleet_code = 'uber_direct'
            WHERE market_id = $1 AND area_code = $2`,
          [market.marketId, a],
        ),
      ),
    ).toBe(DENIED);
    expect(
      await errorCode(
        sql.query(`DELETE FROM platform.service_area_fleet_seeds WHERE market_id = $1`, [
          market.marketId,
        ]),
      ),
    ).toBe(DENIED);
  });

  it('serialises area changes on the area-set lock, and lets shared holders run together', async () => {
    const lock = new PrismaServiceAreaSetLock(db.service);
    const lockOther = new PrismaServiceAreaSetLock(second.service);
    const order: string[] = [];
    const held = gate();
    const release = gate();
    const first = db.unitOfWork.run(market, async () => {
      await lock.lock(market, 'exclusive');
      held.open();
      await release.opened;
      order.push('exclusive done');
      return ok(undefined);
    });
    await held.opened;
    const waiting = second.unitOfWork.run(market, async () => {
      await lockOther.lock(market, 'shared');
      order.push('shared got it');
      return ok(undefined);
    });
    // Another Market is not held up.
    await second.unitOfWork.run(other, async () => {
      await lockOther.lock(other, 'exclusive');
      order.push('other market');
      return ok(undefined);
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    release.open();
    await first;
    await waiting;
    expect(order).toEqual(['other market', 'exclusive done', 'shared got it']);

    // Two shared holders do not wait for each other.
    const both = gate();
    const together = await Promise.all(
      [db, second].map((persistence, index) =>
        persistence.unitOfWork.run(market, async () => {
          await new PrismaServiceAreaSetLock(persistence.service).lock(market, 'shared');
          if (index === 0) both.open();
          await both.opened;
          return ok(index);
        }),
      ),
    );
    expect(together.map((result) => result.ok)).toEqual([true, true]);
  });
});
