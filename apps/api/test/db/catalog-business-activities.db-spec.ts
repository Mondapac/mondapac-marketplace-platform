import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { BusinessActivityState } from '../../src/modules/catalog/domain/business-activity';
import type { ActivityRevisionMeta } from '../../src/modules/catalog/domain/business-activity-revision';
import { PrismaBusinessActivityReader } from '../../src/modules/catalog/infrastructure/prisma-business-activity.reader';
import { PrismaBusinessActivityRepository } from '../../src/modules/catalog/infrastructure/prisma-business-activity.repository';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { sqlState } from './sql-state';
import { testDatabaseUrl } from './test-database';

// The catalog business-activity package on PostgreSQL, for both Market fixtures: the constraints of
// the three tables, the repository (names and links replaced as a set, unique code and name per
// Market, optimistic version), the reader (search in any locale, keyset paging) and Market
// isolation. Each case builds its own activities under a code nobody else uses.

const T0 = Temporal.Instant.from('2026-10-31T00:00:00Z');
const T1 = Temporal.Instant.from('2026-10-31T01:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const tag = (): string => randomUUID().replaceAll('-', '').slice(0, 10);
const rev = (action: ActivityRevisionMeta['action']): ActivityRevisionMeta => ({
  id: uuid7() as Id<'BusinessActivityRevision'>,
  action,
  authorAccountId: uuid7() as Id<'Account'>,
  reason: null,
  at: T1,
});
const letters = (value: string): string =>
  value.replace(/[0-9]/g, (digit) => 'abcdefghij'[Number(digit)]!);

describe.each(TEST_MARKETS)(
  'catalog business activities in market %s (database integration)',
  (code) => {
    const market = marketOf(code);
    const other = marketOf(otherMarketOf(code));
    let persistence: Persistence;
    let repository: PrismaBusinessActivityRepository;
    let reader: PrismaBusinessActivityReader;
    let sql: Client;

    beforeAll(async () => {
      persistence = createPersistence();
      repository = new PrismaBusinessActivityRepository(persistence.service);
      reader = new PrismaBusinessActivityReader(persistence.service);
      sql = new Client({ connectionString: testDatabaseUrl() });
      await sql.connect();
    });
    afterAll(async () => {
      await sql.end();
      await persistence.close();
    });

    const inUnitOf =
      (target: typeof market) =>
      <T>(work: () => Promise<T>): Promise<T> =>
        persistence.unitOfWork
          .run(target, async () => ({ ok: true as const, value: await work() }))
          .then((result) => {
            if (!result.ok) throw new Error('unit failed');
            return result.value;
          });
    const inUnit = inUnitOf(market);

    async function insertCategory(target = market): Promise<Id<'Category'>> {
      const id = uuid7();
      await sql.query(
        `INSERT INTO catalog.platform_categories
           (id, market_id, tenant_id, slug, status, created_by_kind, version, created_at)
         VALUES ($1, $2, $3, $4, 'active', 'seed', 1, $5)`,
        [id, target.marketId, target.tenantId, `ba-${tag()}`, T0.toString()],
      );
      return id as Id<'Category'>;
    }

    function activity(
      unique: string,
      overrides: Partial<BusinessActivityState> = {},
    ): BusinessActivityState {
      return {
        id: uuid7() as Id<'BusinessActivity'>,
        code: `act-${unique}`,
        status: 'active',
        description: null,
        reviewChecklist: [],
        names: [{ locale: 'en', name: `Activity ${unique}` }],
        categoryIds: [],
        createdBy: uuid7() as Id<'Account'>,
        createdAt: T0,
        updatedAt: T0,
        version: 1,
        ...overrides,
      };
    }

    it('stores an activity with its names and links and reads it back', async () => {
      const unique = letters(tag());
      const category = await insertCategory();
      const state = activity(unique, {
        description: 'Meat counter',
        names: [
          { locale: 'ar', name: `جزار ${unique}` },
          { locale: 'en', name: `Butcher ${unique}` },
        ],
        categoryIds: [category],
      });

      expect(await inUnit(() => repository.add(market, state, rev('created')))).toBeNull();
      const found = await inUnit(() => repository.findById(market, state.id));

      expect(found).toEqual(state);
      expect(await inUnit(() => repository.codeTaken(market, state.code))).toBe(true);
      expect(await inUnit(() => repository.codeTaken(market, `${state.code}-x`))).toBe(false);
    });

    it('deletes an activity with its names and links, only in its own Market', async () => {
      const category = await insertCategory();
      const state = activity(letters(tag()), { categoryIds: [category] });
      await inUnit(() => repository.add(market, state, rev('created')));

      expect(await inUnitOf(other)(() => repository.remove(other, state.id, rev('deleted')))).toBe(
        false,
      );
      expect(await inUnit(() => repository.findById(market, state.id))).not.toBeNull();
      expect(await inUnit(() => repository.remove(market, state.id, rev('deleted')))).toBe(true);
      expect(await inUnit(() => repository.findById(market, state.id))).toBeNull();
      expect(await inUnit(() => repository.remove(market, state.id, rev('deleted')))).toBe(false);
      const left = await sql.query(
        'SELECT 1 FROM catalog.business_activity_names WHERE activity_id = $1',
        [state.id],
      );
      expect(left.rowCount).toBe(0);
    });

    it('keeps an activity inside its Market', async () => {
      const state = activity(letters(tag()));
      await inUnit(() => repository.add(market, state, rev('created')));

      expect(await inUnitOf(other)(() => repository.findById(other, state.id))).toBeNull();
      expect(await inUnitOf(other)(() => repository.codeTaken(other, state.code))).toBe(false);
    });

    it('lets the other Market reuse a code and a name, but not this Market', async () => {
      const unique = letters(tag());
      expect(
        await inUnit(() => repository.add(market, activity(unique), rev('created'))),
      ).toBeNull();

      expect(await inUnit(() => repository.add(market, activity(unique), rev('created')))).toBe(
        'business-activity.code-taken',
      );
      expect(
        await inUnit(() =>
          repository.add(
            market,
            activity(`${unique}b`, { names: [{ locale: 'en', name: `ACTIVITY ${unique}` }] }),
            rev('created'),
          ),
        ),
      ).toBe('business-activity.name-taken');
      expect(
        await inUnitOf(other)(() => repository.add(other, activity(unique), rev('created'))),
      ).toBeNull();
    });

    it('replaces names and links as a set under the version it was read at', async () => {
      const unique = letters(tag());
      const [first, second] = [await insertCategory(), await insertCategory()];
      const state = activity(unique, { categoryIds: [first] });
      await inUnit(() => repository.add(market, state, rev('created')));

      const edited: BusinessActivityState = {
        ...state,
        status: 'inactive',
        description: 'Changed',
        names: [{ locale: 'en', name: `Renamed ${unique}` }],
        categoryIds: [second],
        updatedAt: T1,
        version: 2,
      };
      expect(await inUnit(() => repository.save(market, edited, 1, rev('edited')))).toBeNull();

      expect(await inUnit(() => repository.findById(market, state.id))).toEqual(edited);
      await expect(
        inUnit(() => repository.save(market, { ...edited, version: 3 }, 1, rev('edited'))),
      ).rejects.toBeInstanceOf(StaleAggregateError);
    });

    it('appends a revision per write, numbered per activity, and keeps them after a delete', async () => {
      const unique = letters(tag());
      const category = await insertCategory();
      const state = activity(unique, { categoryIds: [category], description: 'First' });
      await inUnit(() => repository.add(market, state, rev('created')));
      const edited: BusinessActivityState = {
        ...state,
        status: 'inactive',
        description: null,
        names: [
          { locale: 'ar', name: `جزار ${unique}` },
          { locale: 'en', name: `Renamed ${unique}` },
        ],
        categoryIds: [],
        updatedAt: T1,
        version: 2,
      };
      const reason = { ...rev('deactivated'), reason: 'Merged into Grocery' };
      await inUnit(() => repository.save(market, edited, 1, reason));

      const history = await inUnit(() => reader.revisions(market, state.id, null, 10));
      expect(history.map((row) => [row.revisionNo, row.action])).toEqual([
        [2, 'deactivated'],
        [1, 'created'],
      ]);
      expect(history[0]).toMatchObject({
        code: state.code,
        status: 'inactive',
        description: null,
        names: edited.names,
        categoryIds: [],
        reason: 'Merged into Grocery',
        authorAccountId: reason.authorAccountId,
      });
      expect(history[1]).toMatchObject({ categoryIds: [category], description: 'First' });
      expect(await inUnit(() => reader.revisions(market, state.id, 2, 10))).toHaveLength(1);
      expect(await inUnitOf(other)(() => reader.revisions(other, state.id, null, 10))).toEqual([]);

      expect(await inUnit(() => repository.remove(market, state.id, rev('deleted')))).toBe(true);
      const kept = await sql.query(
        'SELECT revision_no, action FROM catalog.business_activity_revisions WHERE activity_id = $1 ORDER BY revision_no',
        [state.id],
      );
      expect(kept.rows).toEqual([
        { revision_no: 1, action: 'created' },
        { revision_no: 2, action: 'deactivated' },
        { revision_no: 3, action: 'deleted' },
      ]);
    });

    it('stores the review checklist with the activity and in each revision', async () => {
      const state = activity(letters(tag()));
      await inUnit(() => repository.add(market, state, rev('created')));
      const checklist = [
        { id: uuid7() as Id<'ActivityChecklistItem'>, text: 'Food business registration seen' },
        { id: uuid7() as Id<'ActivityChecklistItem'>, text: 'Cold room — checked' },
      ];
      const edited = { ...state, reviewChecklist: checklist, updatedAt: T1, version: 2 };
      expect(await inUnit(() => repository.save(market, edited, 1, rev('edited')))).toBeNull();

      expect(await inUnit(() => repository.findById(market, state.id))).toEqual(edited);
      expect(await inUnit(() => reader.byIds(market, [state.id]))).toEqual([edited]);
      const history = await inUnit(() => reader.revisions(market, state.id, null, 10));
      expect(history.map((row) => row.reviewChecklist)).toEqual([checklist, []]);
    });

    it('writes no revision when a save is refused for a taken name', async () => {
      const unique = letters(tag());
      const first = activity(`${unique}a`);
      const second = activity(`${unique}b`);
      await inUnit(() => repository.add(market, first, rev('created')));
      await inUnit(() => repository.add(market, second, rev('created')));
      const clash = { ...second, names: first.names, version: 2 };
      expect(await inUnit(() => repository.save(market, clash, 1, rev('edited')))).toBe(
        'business-activity.name-taken',
      );
      expect(await inUnit(() => reader.revisions(market, second.id, null, 10))).toHaveLength(1);
    });

    it('keeps the revision table insert-only and its rows inside their bounds', async () => {
      const state = activity(letters(tag()));
      await inUnit(() => repository.add(market, state, rev('created')));
      await expect(
        sql.query(
          `INSERT INTO catalog.business_activity_revisions
             (id, market_id, tenant_id, activity_id, revision_no, action, code, status, names,
              category_ids, author_account_id, created_at)
           VALUES ($1, $2, $3, $4, 2, 'renamed', $5, 'active', '{}', '{}', $6, now())`,
          [uuid7(), market.marketId, market.tenantId, state.id, state.code, uuid7()],
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        sql.query(
          `INSERT INTO catalog.business_activity_revisions
             (id, market_id, tenant_id, activity_id, revision_no, action, code, status, names,
              category_ids, author_account_id, created_at)
           VALUES ($1, $2, $3, $4, 1, 'edited', $5, 'active', '{}', '{}', $6, now())`,
          [uuid7(), market.marketId, market.tenantId, state.id, state.code, uuid7()],
        ),
      ).rejects.toMatchObject({ code: '23505' });
      await expect(
        sql.query(
          `INSERT INTO catalog.business_activity_revisions
             (id, market_id, tenant_id, activity_id, revision_no, action, code, status, names,
              category_ids, author_account_id, created_at)
           VALUES ($1, $2, $3, $4, 9, 'edited', $5, 'active', '{}', '{}', NULL, now())`,
          [uuid7(), market.marketId, market.tenantId, state.id, state.code],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('counts the published reach of a scope, zero for no category', async () => {
      const category = await insertCategory();
      expect(await inUnit(() => reader.publishedProductReach(market, []))).toEqual({
        all: 0,
        platform: 0,
      });
      expect(
        await inUnit(() => reader.publishedProductReach(market, [category], [category])),
      ).toEqual({ all: 0, platform: 0 });
      expect(await inUnit(() => reader.publishedProductReach(market, [category]))).toEqual({
        all: 0,
        platform: 0,
      });
    });

    it('refuses a link to a category of another Market or to none', async () => {
      const foreign = await insertCategory(other);
      const state = activity(letters(tag()), { categoryIds: [foreign] });

      await expect(inUnit(() => repository.add(market, state, rev('created')))).rejects.toThrow();
      const missing = activity(letters(tag()), { categoryIds: [uuid7() as Id<'Category'>] });
      await expect(inUnit(() => repository.add(market, missing, rev('created')))).rejects.toThrow();
    });

    it('filters by a linked category or by having none, and counts products without error', async () => {
      const unique = letters(tag());
      const category = await insertCategory();
      const linked = activity(`${unique}-linked`, { categoryIds: [category] });
      const bare = activity(`${unique}-bare`);
      await inUnit(() => repository.add(market, linked, rev('created')));
      await inUnit(() => repository.add(market, bare, rev('created')));
      const base = {
        status: null,
        search: unique,
        sort: 'code',
        direction: 'asc',
        offset: 0,
        limit: 10,
      } as const;

      const inCategory = await inUnit(() => reader.page(market, { ...base, categoryId: category }));
      expect(inCategory.map((row) => row.id)).toEqual([linked.id]);
      const none = await inUnit(() =>
        reader.page(market, { ...base, onlyWithoutCategories: true }),
      );
      expect(none.map((row) => row.id)).toEqual([bare.id]);
      expect(
        await inUnit(() => reader.count(market, { ...base, onlyWithoutCategories: true })),
      ).toBe(1);
      // The sellers sort is the use case's job; the reader falls back to the code order.
      const bySellers = await inUnit(() => reader.page(market, { ...base, sort: 'sellers' }));
      expect(bySellers.map((row) => row.id)).toEqual([bare.id, linked.id]);

      expect(await inUnit(() => reader.publishedProductCount(market, []))).toBe(0);
      expect(await inUnit(() => reader.publishedProductCount(market, [category]))).toBe(0);
    });

    it('lists by code with keyset paging, a status filter and a search in any locale', async () => {
      const unique = letters(tag());
      const states = ['a', 'b', 'c'].map((suffix) =>
        activity(`${unique}-${suffix}`, {
          status: suffix === 'b' ? 'inactive' : 'active',
          names: [
            { locale: 'ar', name: `بقالة ${unique}${suffix}` },
            { locale: 'en', name: `Shop ${unique}${suffix}` },
          ],
        }),
      );
      for (const state of states) await inUnit(() => repository.add(market, state, rev('created')));

      const page1 = await inUnit(() =>
        reader.list(market, { status: null, search: unique, afterId: null, limit: 2 }),
      );
      expect(page1.items.map((i) => i.code)).toEqual([states[0]!.code, states[1]!.code]);
      expect(page1.nextAfterId).toBe(states[1]!.id);
      const page2 = await inUnit(() =>
        reader.list(market, { status: null, search: unique, afterId: page1.nextAfterId, limit: 2 }),
      );
      expect(page2.items.map((i) => i.code)).toEqual([states[2]!.code]);
      expect(page2.nextAfterId).toBeNull();

      const inactive = await inUnit(() =>
        reader.list(market, { status: 'inactive', search: unique, afterId: null, limit: 10 }),
      );
      expect(inactive.items.map((i) => i.id)).toEqual([states[1]!.id]);
      const arabic = await inUnit(() =>
        reader.list(market, { status: null, search: 'بقالة', afterId: null, limit: 100 }),
      );
      expect(arabic.items.some((i) => i.id === states[0]!.id)).toBe(true);
      const foreign = await inUnitOf(other)(() =>
        reader.list(other, { status: null, search: unique, afterId: null, limit: 10 }),
      );
      expect(foreign.items).toEqual([]);
      // The numbered read: sorted both ways, offset, count, and a wildcard matched as typed.
      const filter = { status: null, search: unique } as const;
      expect(await inUnit(() => reader.count(market, filter))).toBe(3);

      // The created range: `createdFrom` inclusive and `createdTo` exclusive, on every read.
      const created = (from: Temporal.Instant | null, to: Temporal.Instant | null) => ({
        ...filter,
        createdFrom: from,
        createdTo: to,
      });
      expect(await inUnit(() => reader.count(market, created(T0, null)))).toBe(3);
      expect(await inUnit(() => reader.count(market, created(null, T0)))).toBe(0);
      expect(await inUnit(() => reader.count(market, created(T0, T1)))).toBe(3);
      expect(await inUnit(() => reader.count(market, created(T1, null)))).toBe(0);
      expect(
        await inUnit(() =>
          reader.page(market, {
            ...created(T0.add({ nanoseconds: 1 }), null),
            sort: 'code',
            direction: 'asc',
            offset: 0,
            limit: 5,
          }),
        ),
      ).toEqual([]);
      expect(
        (await inUnit(() => reader.list(market, { ...created(T0, T1), afterId: null, limit: 10 })))
          .items,
      ).toHaveLength(3);
      expect(
        (
          await inUnit(() =>
            reader.list(market, { ...created(T1, null), afterId: null, limit: 10 }),
          )
        ).items,
      ).toEqual([]);
      const desc = await inUnit(() =>
        reader.page(market, { ...filter, sort: 'code', direction: 'desc', offset: 1, limit: 5 }),
      );
      expect(desc.map((i) => i.code)).toEqual([states[1]!.code, states[0]!.code]);
      const byStatus = await inUnit(() =>
        reader.page(market, { ...filter, sort: 'status', direction: 'asc', offset: 0, limit: 5 }),
      );
      expect(byStatus.map((i) => i.status)).toEqual(['active', 'active', 'inactive']);
      expect(await inUnit(() => reader.count(market, { status: null, search: '%' }))).toBe(0);
      expect(await inUnitOf(other)(() => reader.count(other, filter))).toBe(0);
    });

    it('enforces the CHECKs of the three tables', async () => {
      const insertActivity = (overrides: Record<string, unknown>) => {
        const row = {
          id: uuid7(),
          market_id: market.marketId,
          tenant_id: market.tenantId,
          code: `chk-${letters(tag())}`,
          status: 'active',
          created_by: uuid7(),
          created_at: T0.toString(),
          updated_at: T0.toString(),
          version: 1,
          ...overrides,
        };
        const columns = Object.keys(row);
        return sqlState(
          sql,
          `INSERT INTO catalog.business_activities (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
          Object.values(row),
        );
      };

      expect(await insertActivity({ code: 'Bad Code' })).toBe('23514');
      expect(await insertActivity({ status: 'deleted' })).toBe('23514');
      expect(await insertActivity({ version: 0 })).toBe('23514');
      expect(await insertActivity({ description: ' padded ' })).toBe('23514');
      expect(await insertActivity({ description: 'x'.repeat(301) })).toBe('23514');
      expect(await insertActivity({ tenant_id: 'BAD' })).toBe('23514');
      expect(await insertActivity({ review_checklist: '{}' })).toBe('23514');
      expect(
        await insertActivity({
          review_checklist: JSON.stringify(
            Array.from({ length: 11 }, (_, i) => ({ id: i, text: 'x' })),
          ),
        }),
      ).toBe('23514');

      const state = activity(letters(tag()));
      await inUnit(() => repository.add(market, state, rev('created')));
      const insertName = (locale: string, name: string) =>
        sqlState(
          sql,
          `INSERT INTO catalog.business_activity_names (market_id, tenant_id, activity_id, locale, name)
           VALUES ($1, $2, $3, $4, $5)`,
          [market.marketId, market.tenantId, state.id, locale, name],
        );
      expect(await insertName('EN!', 'Name')).toBe('23514');
      expect(await insertName('fr', ' Padded ')).toBe('23514');
      expect(await insertName('fr', '')).toBe('23514');
    });

    it('tells which activity ids exist and are active in the Market', async () => {
      const active = activity(letters(tag()));
      const inactive = activity(letters(tag()), { status: 'inactive' });
      const foreign = activity(letters(tag()));
      const unknown = uuid7() as Id<'BusinessActivity'>;
      await inUnit(() => repository.add(market, active, rev('created')));
      await inUnit(() => repository.add(market, inactive, rev('created')));
      await inUnitOf(other)(() => repository.add(other, foreign, rev('created')));

      const answer = await inUnit(() =>
        reader.activeIds(market, [active.id, inactive.id, foreign.id, unknown]),
      );
      expect([...answer]).toEqual([active.id]);
      expect([...(await inUnit(() => reader.activeIds(market, [])))]).toEqual([]);
    });

    it('never lets the application change a code or a creator', async () => {
      const state = activity(letters(tag()));
      await inUnit(() => repository.add(market, state, rev('created')));

      expect(
        await sqlState(sql, 'UPDATE catalog.business_activities SET code = $2 WHERE id = $1', [
          state.id,
          'renamed',
        ]),
      ).toBe('42501');
      expect(
        await sqlState(
          sql,
          'UPDATE catalog.business_activities SET created_by = $2 WHERE id = $1',
          [state.id, uuid7()],
        ),
      ).toBe('42501');
    });
  },
);
