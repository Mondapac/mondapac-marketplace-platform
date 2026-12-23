import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaSearchSettingsStore } from '../../src/modules/storefront/infrastructure/prisma-search-settings.store';
import type { SearchSettings } from '../../src/modules/storefront/domain/search-settings';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The site search settings table (Settings › Storefront › Site search) as the application role, in
// both Market fixtures: versions are written once, one Market never sees another's, the table
// CHECKs hold, and the migration's one-time copy of the old "popular and suggested" list.

let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

const MIGRATION = join(
  __dirname,
  '../../../../prisma/migrations/20261223190000_storefront_search_settings/migration.sql',
);

/** The copy statement of the migration itself, so the test runs what production ran. */
function copyStatement(): string {
  const found = /^WITH "entries" AS[\s\S]*?DO NOTHING;$/mu.exec(readFileSync(MIGRATION, 'utf8'));
  if (found === null) throw new Error('the copy statement is not in the migration');
  return found[0];
}

describe.each(TEST_MARKETS)('site search settings in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let sql: Client;
  let store: PrismaSearchSettingsStore;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaSearchSettingsStore(persistence.service);
  });
  afterAll(async () => {
    await sql.end();
    await persistence.close();
  });

  const inUnit = <T>(target: typeof market, work: () => Promise<T>) =>
    persistence.unitOfWork
      .run(target, async () => ok(await work()))
      .then((r) => {
        if (!r.ok) throw new Error('refused');
        return r.value;
      });

  it('keeps versions insert-only per Market and refuses a repeated version', async () => {
    expect(await inUnit(market, () => store.latest(market))).toBeNull();
    const changedBy = uuid7() as Id<'Account'>;
    const changedAt = Temporal.Instant.from('2026-12-23T01:00:00Z');
    const settings: SearchSettings = {
      popular: [
        { kind: 'word', text: `lamb ${code}` },
        { kind: 'category', id: uuid7() },
      ],
    };
    const append = (version: number, next: SearchSettings) =>
      inUnit(market, () => store.append(market, { version, settings: next, changedAt, changedBy }));
    expect(await append(1, settings)).toBe(true);
    expect(await append(1, { popular: [] })).toBe(false);
    expect(await inUnit(market, () => store.latest(market))).toEqual({
      version: 1,
      settings,
      changedAt,
    });
    expect(await append(2, { popular: [] })).toBe(true);
    expect((await inUnit(market, () => store.latest(market)))?.settings.popular).toEqual([]);
    const theirs = await inUnit(other, () => store.latest(other));
    expect(JSON.stringify(theirs?.settings ?? {})).not.toContain(`lamb ${code}`);
    await expect(
      sql.query('UPDATE storefront.search_settings_versions SET version = 9 WHERE market_id = $1', [
        code,
      ]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      sql.query('DELETE FROM storefront.search_settings_versions WHERE market_id = $1', [code]),
    ).rejects.toThrow(/permission denied/);
  });

  it('refuses rows that break a table CHECK', async () => {
    const insert = (over: Record<string, unknown>) => {
      const row = { market: code, tenant: market.tenantId, version: 900, document: '{}', ...over };
      return sql.query(
        `INSERT INTO storefront.search_settings_versions
           (market_id, version, tenant_id, document, changed_at, changed_by)
         VALUES ($1, $2, $3, $4::jsonb, now(), $5)`,
        [row.market, row.version, row.tenant, row.document, uuid7()],
      );
    };
    await expect(insert({ version: 0 })).rejects.toThrow(/versions_version_check/);
    await expect(insert({ document: '[]' })).rejects.toThrow(/versions_document_check/);
    await expect(
      insert({ document: JSON.stringify({ popular: ['x'.repeat(33_000)] }) }),
    ).rejects.toThrow(/versions_document_check/);
    await expect(insert({ market: 'au' })).rejects.toThrow(/versions_market_id_check/);
    await expect(insert({ tenant: 'Default' })).rejects.toThrow(/versions_tenant_id_check/);
  });
});

describe('the one-time copy of the old popular list (database)', () => {
  // Markets of this test only, in a transaction that is rolled back.
  let sql: Client;
  beforeAll(async () => {
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  beforeEach(() => sql.query('BEGIN'));
  afterEach(() => sql.query('ROLLBACK'));
  afterAll(() => sql.end());

  const admin = uuid7();
  const entry = (categoryId: string, label?: string, enabled = true) => ({
    id: uuid7(),
    module: 'nav-category',
    enabled,
    config: label === undefined ? { categoryId } : { categoryId, label },
  });
  const navigation = async (
    marketId: string,
    placements: unknown,
    state: 'published' | 'draft' = 'published',
    systemKey = 'navigation',
  ) => {
    const page = uuid7();
    await sql.query(
      `INSERT INTO storefront.pages (id, market_id, tenant_id, kind, system_key, template_key, title,
         seo, created_at, updated_at, updated_by)
       VALUES ($1, $2, 'default', 'system', $3, $4, 'Page', '{}', now(), now(), $5)`,
      [page, marketId, systemKey, `system.${systemKey}`, admin],
    );
    await sql.query(
      `INSERT INTO storefront.page_versions (id, market_id, tenant_id, page_id, version_no, state,
         placements, created_at, created_by, updated_at, updated_by, published_at, published_by)
       VALUES ($1, $2, 'default', $3, 1, $4, $5::jsonb, now(), $6, now(), $6,
         CASE WHEN $4 = 'published' THEN now() END, CASE WHEN $4 = 'published' THEN $6::uuid END)`,
      [uuid7(), marketId, page, state, JSON.stringify(placements), admin],
    );
  };
  const copied = async (marketId: string) => {
    await sql.query(copyStatement());
    const { rows } = await sql.query<{ version: number; document: unknown; changed_by: string }>(
      `SELECT version, document, changed_by FROM storefront.search_settings_versions
       WHERE market_id = $1`,
      [marketId],
    );
    return rows;
  };

  it('copies what buyers see today: labels as words, the rest as categories, in order', async () => {
    const [a, b, c] = [uuid7(), uuid7(), uuid7()] as const;
    await navigation('QS1', {
      rail: [],
      'drawer-popular': [
        entry(b, ' Lamb   chops '),
        entry(a),
        entry(c, 'Off', false),
        entry(c, 'LAMB CHOPS'),
        entry(a),
        entry(c, 'x'),
        entry(c, 'گوشت'),
      ],
    });
    await navigation('QS2', { 'drawer-popular': [entry(c)] });
    expect(await copied('QS1')).toEqual([
      {
        version: 1,
        changed_by: admin,
        document: {
          popular: [
            { kind: 'word', text: 'Lamb chops' },
            { kind: 'category', id: a },
            { kind: 'category', id: c },
            { kind: 'word', text: 'گوشت' },
          ],
        },
      },
    ]);
    // Each Market gets its own list, and running it again changes nothing.
    expect(await copied('QS2')).toMatchObject([
      { version: 1, document: { popular: [{ kind: 'category', id: c }] } },
    ]);
  });

  it('writes no row for an unpublished, empty, missing or damaged list', async () => {
    await navigation('QS1', { 'drawer-popular': [entry(uuid7())] }, 'draft');
    await navigation('QS2', { 'drawer-popular': [] });
    await navigation('QS3', { rail: [] });
    await navigation('QS4', { 'drawer-popular': 'x' });
    await navigation('QS5', { 'drawer-popular': [entry(uuid7())] }, 'published', 'home');
    for (const marketId of ['QS1', 'QS2', 'QS3', 'QS4', 'QS5']) {
      expect(await copied(marketId)).toEqual([]);
    }
  });
});
