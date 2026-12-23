import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  MAX_SAVED_PAGE_LAYOUTS,
  type SavedPageLayout,
} from '../../src/modules/storefront/application/ports/page-layout.repository';
import { PrismaPageLayoutRepository } from '../../src/modules/storefront/infrastructure/prisma-page-layout.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Saved page layouts as the application role, in both Market fixtures (page editor PR 3.1): saved,
// listed newest first, found and deleted only inside their own Market; the CHECKs refuse a name
// that is empty, too long or holds a control character; the API cannot change a saved layout.

const T0 = Temporal.Instant.from('2026-12-23T08:00:00Z');
const CHECK = '23514';
const DENIED = '42501';

describe.each(TEST_MARKETS)('saved page layouts in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let sql: Client;
  let repo: PrismaPageLayoutRepository;

  const inUnit = <T>(target: MarketContext, work: () => Promise<T>) =>
    db.unitOfWork.run(target, async () => ok(await work()));
  const value = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    repo = new PrismaPageLayoutRepository(db.service);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const saved = (name: string, at = T0): SavedPageLayout => ({
    id: ids.next<'StorefrontPageLayout'>(),
    name,
    templateKey: 'campaign-landing',
    placements: { hero: [], main: [] },
    layout: { main: [] },
    createdAt: at,
    createdBy: ids.next<'Account'>(),
  });

  it('saves, finds, lists newest first and deletes inside its own Market', async () => {
    const first = saved(`First ${code}`, T0);
    const second = { ...saved(`Second ${code}`, T0.add({ minutes: 1 })), layout: null };
    value(await inUnit(market, () => repo.insert(market, first)));
    value(await inUnit(market, () => repo.insert(market, second)));

    const listed = value(await inUnit(market, () => repo.list(market)));
    const names = listed.map((row) => row.name);
    expect(names.indexOf(second.name)).toBeLessThan(names.indexOf(first.name));
    expect(value(await inUnit(market, () => repo.find(market, second.id)))).toMatchObject({
      name: second.name,
      templateKey: 'campaign-landing',
      layout: null,
    });
    expect(value(await inUnit(market, () => repo.find(market, first.id)))).toMatchObject({
      layout: { main: [] },
    });
    // Another Market sees and deletes nothing of it.
    expect(value(await inUnit(other, () => repo.find(other, first.id)))).toBeNull();
    expect(value(await inUnit(other, () => repo.delete(other, first.id)))).toBe(false);
    expect(value(await inUnit(market, () => repo.delete(market, first.id)))).toBe(true);
    expect(value(await inUnit(market, () => repo.delete(market, first.id)))).toBe(false);
    expect(value(await inUnit(market, () => repo.count(market)))).toBeGreaterThanOrEqual(1);
    expect(MAX_SAVED_PAGE_LAYOUTS).toBe(50);
  });

  const insert = (name: string) =>
    sql.query(
      `INSERT INTO storefront.page_layouts (id, market_id, tenant_id, name, template_key,
         placements, created_at, created_by)
       VALUES ($1, $2, 'default', $3, 'campaign-landing', '{}'::jsonb, $4, $5)`,
      [ids.next(), market.marketId, name, T0.toString(), ids.next()],
    );

  it('refuses an empty name, one over 80 characters and one with a control character', async () => {
    await expect(insert('')).rejects.toMatchObject({ code: CHECK });
    await expect(insert('x'.repeat(81))).rejects.toMatchObject({ code: CHECK });
    await expect(insert('two\nlines')).rejects.toMatchObject({ code: CHECK });
    await expect(insert('x'.repeat(80))).resolves.toBeDefined();
  });

  it('cannot change a saved layout, only delete it', async () => {
    const row = saved(`Fixed ${code}`);
    value(await inUnit(market, () => repo.insert(market, row)));
    await expect(
      sql.query('UPDATE storefront.page_layouts SET name = $2 WHERE id = $1', [row.id, 'Other']),
    ).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query('UPDATE storefront.page_layouts SET placements = $2 WHERE id = $1', [row.id, '{}']),
    ).rejects.toMatchObject({ code: DENIED });
  });
});
