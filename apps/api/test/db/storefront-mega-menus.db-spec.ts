import { err, ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { NewMegaMenuVersion } from '../../src/modules/storefront/application/ports/mega-menu.store';
import {
  EMPTY_MENU,
  MENU_LIMITS,
  type MenuDocument,
} from '../../src/modules/storefront/domain/mega-menu';
import { PrismaMegaMenuStore } from '../../src/modules/storefront/infrastructure/prisma-mega-menu.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The mega menu tables (CMS › Mega menus, phase 1) as the application role, in both Market
// fixtures: versions are written once and a race has one winner, a refused unit leaves nothing,
// the 30 places of a Market hold under a race, one Market never sees or names another's menu, a
// damaged document is never served, and the table CHECKs and foreign keys hold.

let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('mega menus in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const by = uuid7() as Id<'Account'>;
  const at = Temporal.Instant.from('2026-12-23T01:00:00Z');
  let persistence: Persistence;
  let sql: Client;
  let store: PrismaMegaMenuStore;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaMegaMenuStore(persistence.service);
  });
  afterAll(async () => {
    await sql.end();
    await persistence.close();
  });
  // Each test starts with every place of this Market free.
  beforeEach(() =>
    sql.query(
      `UPDATE storefront.mega_menus SET archived_at = now() WHERE market_id = $1 AND archived_at IS NULL`,
      [market.marketId],
    ),
  );

  /** One unit that commits; `false` from a store write refuses it, like the use case does. */
  const inUnit = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const result = await persistence.unitOfWork.run<T, T>(target, async () => {
      const answer = await work();
      return answer === false ? err(answer) : ok(answer);
    });
    return result.ok ? result.value : result.error;
  };
  const document = (label: string): MenuDocument => ({
    items: [
      {
        id: 'offers',
        label,
        shown: true,
        target: { kind: 'site-page', key: 'offers' },
        panel: null,
      },
    ],
  });
  const version = (n: number, over: Partial<NewMegaMenuVersion> = {}): NewMegaMenuVersion => ({
    version: n,
    kind: 'draft',
    document: EMPTY_MENU,
    restoredFrom: null,
    changedAt: at,
    changedBy: by,
    ...over,
  });
  const create = async (name: string, target = market) => {
    const id = uuid7() as Id<'StorefrontMegaMenu'>;
    const outcome = await inUnit(() => store.create(target, { id, name }, version(1)), target);
    expect(outcome).toBe('created');
    return id;
  };
  const append = (id: Id<'StorefrontMegaMenu'>, expected: number, record: NewMegaMenuVersion) =>
    inUnit(() => store.append(market, id, expected, record));

  it('keeps versions insert-only, moves the menu with them and reads them back', async () => {
    const id = await create('Main');
    const draft = document('Offers');
    expect(await append(id, 1, version(2, { document: draft }))).toBe(true);
    expect(await append(id, 2, version(3, { document: draft, kind: 'published' }))).toBe(true);
    expect(await append(id, 3, version(4, { document: draft, restoredFrom: 3 }))).toBe(true);

    const menu = await inUnit(() => store.find(market, id));
    expect(menu).toMatchObject({ name: 'Main', version: 4, publishedVersion: 3 });
    expect(await inUnit(() => store.findVersion(market, id, 4))).toEqual(
      version(4, { document: draft, restoredFrom: 3 }),
    );
    expect(
      (await inUnit(() => store.published(market, id, 5))).map((record) => record.version),
    ).toEqual([3]);
    const newest = await inUnit(() => store.newestVersions(market, [menu!]));
    expect(newest.get(id)?.document).toEqual(draft);

    expect(await inUnit(() => store.rename(market, id, 'Renamed', { at, by }))).toBe(true);
    expect((await inUnit(() => store.list(market))).map((row) => row.name)).toEqual(['Renamed']);
  });

  it('lets one of two simultaneous writes win; the other leaves no version behind', async () => {
    const id = await create('Race');
    const answers = await Promise.all([
      append(id, 1, version(2, { document: document('First') })),
      append(id, 1, version(2, { document: document('Second') })),
    ]);
    expect([...answers].sort()).toEqual([false, true]);
    const kept = await inUnit(() => store.findVersion(market, id, 2));
    expect(kept?.document).toEqual(document(answers[0] ? 'First' : 'Second'));
    // A version past the menu's own is refused, and its row is rolled back.
    expect(await append(id, 1, version(3))).toBe(false);
    expect(await inUnit(() => store.findVersion(market, id, 3))).toBeNull();
  });

  it('archives once: the menu is not found, takes no version and keeps its history', async () => {
    const id = await create('Old');
    expect(await inUnit(() => store.archive(market, id, 9, { at, by }))).toBe(false);
    expect(await inUnit(() => store.archive(market, id, 1, { at, by }))).toBe(true);
    expect(await inUnit(() => store.archive(market, id, 1, { at, by }))).toBe(false);
    expect(await inUnit(() => store.find(market, id))).toBeNull();
    expect(await append(id, 1, version(2))).toBe(false);
    expect(await inUnit(() => store.rename(market, id, 'X', { at, by }))).toBe(false);
    const { rows } = await sql.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM storefront.mega_menu_versions WHERE menu_id = $1`,
      [id],
    );
    expect(rows[0]?.n).toBe(1);
  });

  it('holds 30 menus, also when two are added at the same moment', async () => {
    for (let n = 1; n < MENU_LIMITS.menus; n += 1) await create(`Menu ${n}`);
    const add = () => {
      const id = uuid7() as Id<'StorefrontMegaMenu'>;
      return inUnit(() => store.create(market, { id, name: 'Last' }, version(1)));
    };
    const outcomes = await Promise.all([add(), add()]);
    expect(outcomes.filter((outcome) => outcome === 'created')).toHaveLength(1);
    expect(await add()).toBe('full');
    const menus = await inUnit(() => store.list(market));
    expect(menus).toHaveLength(MENU_LIMITS.menus);
    // An archived menu frees its place.
    await inUnit(() => store.archive(market, menus[0]!.id, 1, { at, by }));
    expect(await add()).toBe('created');
  });

  it('keeps the Markets apart, in the reads and in the keys', async () => {
    const id = await create('Mine');
    expect(await inUnit(() => store.find(other, id), other)).toBeNull();
    expect(await inUnit(() => store.findVersion(other, id, 1), other)).toBeNull();
    expect(await inUnit(() => store.rename(other, id, 'X', { at, by }), other)).toBe(false);
    await expect(
      sql.query(
        `INSERT INTO storefront.mega_menu_versions
           (market_id, menu_id, version, tenant_id, kind, document, changed_at, changed_by)
         VALUES ($1, $2, 2, $3, 'draft', '{"items":[]}', now(), $4)`,
        [other.marketId, id, other.tenantId, by],
      ),
    ).rejects.toThrow(/mega_menu_versions_market_id_menu_id_fkey/);
  });

  it('answers a stored document that fails the checks as null, never served', async () => {
    const id = await create('Damaged');
    await sql.query(
      `INSERT INTO storefront.mega_menu_versions
         (market_id, menu_id, version, tenant_id, kind, document, changed_at, changed_by)
       VALUES ($1, $2, 2, $3, 'published', $4::jsonb, now(), $5)`,
      [market.marketId, id, market.tenantId, JSON.stringify(document('<script>')), by],
    );
    expect((await inUnit(() => store.findVersion(market, id, 2)))?.document).toBeNull();
  });

  it('refuses rows that break a table CHECK or a key', async () => {
    const id = await create('Checks');
    const insert = (over: Record<string, unknown>) => {
      const row = { version: 900, kind: 'draft', document: '{"items":[]}', from: null, ...over };
      return sql.query(
        `INSERT INTO storefront.mega_menu_versions
           (market_id, menu_id, version, tenant_id, kind, document, restored_from, changed_at, changed_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, now(), $8)`,
        [market.marketId, id, row.version, market.tenantId, row.kind, row.document, row.from, by],
      );
    };
    await expect(insert({ version: 0 })).rejects.toThrow(/mega_menu_versions_version_check/);
    await expect(insert({ kind: 'live' })).rejects.toThrow(/mega_menu_versions_kind_check/);
    await expect(insert({ document: '[]' })).rejects.toThrow(/mega_menu_versions_document_check/);
    await expect(
      insert({ document: JSON.stringify({ items: 'x'.repeat(140_000) }) }),
    ).rejects.toThrow(/mega_menu_versions_document_check/);
    await expect(insert({ from: 900 })).rejects.toThrow(/mega_menu_versions_restored_from_check/);
    await expect(insert({ from: 899 })).rejects.toThrow(/restored_from_fkey/);

    const update = (set: string) =>
      sql.query(`UPDATE storefront.mega_menus SET ${set} WHERE id = $1`, [id]);
    // The application role never moves a menu to another place, Market or creator.
    await expect(update('slot = 2')).rejects.toThrow(/permission denied/);
    await expect(
      sql.query(
        `INSERT INTO storefront.mega_menus
           (id, market_id, tenant_id, name, slot, version, created_at, created_by, updated_at, updated_by)
         VALUES ($1, $2, $3, 'X', 31, 1, now(), $4, now(), $4)`,
        [uuid7(), market.marketId, market.tenantId, by],
      ),
    ).rejects.toThrow(/mega_menus_slot_check/);
    await expect(update(`name = ''`)).rejects.toThrow(/mega_menus_name_check/);
    await expect(update('published_version = 2')).rejects.toThrow(
      /mega_menus_published_version_check/,
    );
    await expect(update('version = 7, published_version = 5')).rejects.toThrow(
      /mega_menus_market_id_id_published_version_fkey/,
    );
  });
});
