import { err, ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { NewSiteMenuVersion } from '../../src/modules/storefront/application/ports/site-menu.store';
import {
  DEFAULT_SITE_MENUS,
  SITE_MENU_LIMITS,
  readStoredSiteMenu,
  type SiteMenu,
} from '../../src/modules/storefront/domain/site-menu';
import { PrismaSiteMenuStore } from '../../src/modules/storefront/infrastructure/prisma-site-menu.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// `storefront.site_menu_versions` (CMS › Menus, PR 2.1) as the application role, in both Market
// fixtures: rows are written once, a race has one winner, the two menus and the Markets never
// mix, a damaged document is never served, and the table CHECKs and the foreign key hold. Rows are
// never deleted, so every test goes on from the newest version.

const by = uuidV7(Date.now(), crypto.getRandomValues(new Uint8Array(10))) as Id<'Account'>;

describe.each(TEST_MARKETS)('site menu versions in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const at = Temporal.Instant.from('2026-12-23T01:00:00Z');
  let persistence: Persistence;
  let sql: Client;
  let store: PrismaSiteMenuStore;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    store = new PrismaSiteMenuStore(persistence.service);
  });
  afterAll(async () => {
    await sql.end();
    await persistence.close();
  });

  /** One unit that commits; `false` from a store write refuses it, like the use case does. */
  const inUnit = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const result = await persistence.unitOfWork.run<T, T>(target, async () => {
      const answer = await work();
      return answer === false ? err(answer) : ok(answer);
    });
    return result.ok ? result.value : result.error;
  };
  const row = (
    menu: SiteMenu,
    version: number,
    over: Partial<NewSiteMenuVersion> = {},
  ): NewSiteMenuVersion => ({
    version,
    kind: 'draft',
    document: DEFAULT_SITE_MENUS[menu],
    restoredFrom: null,
    changedAt: at,
    changedBy: by,
    ...over,
  });
  const newest = async (menu: SiteMenu) =>
    (await inUnit(() => store.latest(market, menu)))?.version ?? 0;
  const append = (menu: SiteMenu, record: NewSiteMenuVersion) =>
    inUnit(() => store.append(market, menu, record));

  it('keeps the versions of each menu and reads them back', async () => {
    const [left, browse] = [await newest('left'), await newest('browse')];
    expect(await append('left', row('left', left + 1, { kind: 'published' }))).toBe(true);
    expect(await append('left', row('left', left + 2, { restoredFrom: left + 1 }))).toBe(true);
    expect(await inUnit(() => store.latest(market, 'left'))).toEqual(
      row('left', left + 2, { restoredFrom: left + 1 }),
    );
    expect((await inUnit(() => store.published(market, 'left', 1)))[0]?.version).toBe(left + 1);
    expect(await newest('browse')).toBe(browse);
    expect(await append('browse', row('browse', browse + 1))).toBe(true);
    expect((await inUnit(() => store.find(market, 'browse', browse + 1)))?.document).toEqual(
      DEFAULT_SITE_MENUS.browse,
    );
  });

  it("never reads another Market's version", async () => {
    const version = (await newest('left')) + 1000;
    expect(await inUnit(() => store.append(other, 'left', row('left', version)), other)).toBe(true);
    expect(await inUnit(() => store.find(market, 'left', version))).toBeNull();
    await expect(inUnit(() => store.latest(other, 'left'))).rejects.toThrow();
  });

  it('lets one of two first changes win; the other leaves none of its rows', async () => {
    const start = await newest('browse');
    const rows = (label: string) => [
      row('browse', start + 1, { kind: 'published' }),
      row('browse', start + 2, {
        document: {
          ...DEFAULT_SITE_MENUS.browse,
          shortcuts: [{ ...DEFAULT_SITE_MENUS.browse.shortcuts[0]!, label }],
        },
      }),
    ];
    const change = (label: string) =>
      inUnit(async () => {
        for (const record of rows(label)) {
          if (!(await store.append(market, 'browse', record))) return false;
        }
        return true;
      });
    const answers = await Promise.all([change('First'), change('Second')]);
    expect([...answers].sort()).toEqual([false, true]);
    expect(await newest('browse')).toBe(start + 2);
    expect((await inUnit(() => store.latest(market, 'browse')))?.document).toEqual(
      rows(answers[0] ? 'First' : 'Second')[1]!.document,
    );
  });

  const insert = (over: Record<string, unknown> = {}) => {
    const values = {
      market_id: market.marketId,
      menu: 'left',
      version: 1_000_000,
      tenant_id: 'default',
      kind: 'draft',
      document: '{}',
      restored_from: null,
      changed_at: at.toString(),
      changed_by: by,
      ...over,
    };
    const keys = Object.keys(values);
    return sql.query(
      `INSERT INTO storefront.site_menu_versions (${keys.join(', ')})
       VALUES (${keys.map((_, n) => `$${n + 1}`).join(', ')})`,
      Object.values(values),
    );
  };

  it.each([
    ['another menu', { menu: 'popular' }, 'site_menu_versions_menu_check'],
    ['another kind', { kind: 'live' }, 'site_menu_versions_kind_check'],
    ['version 0', { version: 0 }, 'site_menu_versions_version_check'],
    ['a list as the document', { document: '[]' }, 'site_menu_versions_document_check'],
    [
      'a document past 64 KiB',
      { document: JSON.stringify({ x: 'x'.repeat(65_536) }) },
      'site_menu_versions_document_check',
    ],
    ['a restore of itself', { restored_from: 1_000_000 }, 'site_menu_versions_restored_from_check'],
    [
      'a restore of a version that is not there',
      { restored_from: 999_999 },
      'site_menu_versions_market_id_menu_restored_from_fkey',
    ],
  ])('refuses %s', async (_name, over, constraint) => {
    await expect(insert(over)).rejects.toMatchObject({ constraint });
  });

  it('never serves a damaged document, and holds the largest valid one', async () => {
    const version = (await newest('left')) + 1;
    await insert({ version, document: '{"items":[{"id":"x"}],"showMoreAfter":null}' });
    expect(await inUnit(() => store.find(market, 'left', version))).toMatchObject({
      document: null,
    });
    const largest = {
      items: Array.from({ length: SITE_MENU_LIMITS.leftItems }, (_, n) => ({
        id: `link-${n}`,
        label: 'ش'.repeat(SITE_MENU_LIMITS.label),
        icon: 'store',
        target: {
          kind: 'external',
          url: `https://example.com/${'a'.repeat(280)}`,
          newTab: true,
        },
        shown: true,
      })),
      showMoreAfter: 5,
    };
    const document = readStoredSiteMenu('left', largest);
    expect(document).toEqual(largest);
    expect(await append('left', row('left', version + 1, { document: document! }))).toBe(true);
    expect((await inUnit(() => store.latest(market, 'left')))?.document).toEqual(largest);
  });
});
